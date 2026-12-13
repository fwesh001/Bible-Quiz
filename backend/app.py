import os
import hmac
import re
import logging
import threading
from contextlib import contextmanager
from urllib.parse import urlparse, parse_qsl, urlencode, urlunparse, quote, unquote

from flask import Flask, request, jsonify, abort, send_from_directory
from flask_cors import CORS
import psycopg2
from psycopg2.extras import RealDictCursor
from werkzeug.security import check_password_hash
from dotenv import load_dotenv


logging.basicConfig(level=logging.INFO, format='[%(asctime)s] [%(levelname)s] %(message)s')
logger = logging.getLogger(__name__)

backend_dir = os.path.dirname(__file__)
parent_dir = os.path.abspath(os.path.join(backend_dir, '..'))

# Local development support: load environment values from .env if present
load_dotenv(os.path.join(parent_dir, '.env'))
load_dotenv(os.path.join(backend_dir, '.env'))

app = Flask(__name__, static_folder=None)
app.config['MAX_CONTENT_LENGTH'] = 32 * 1024

# Same-origin deployment needs no CORS permission. Keep loopback previews usable.
allowed_origins = [re.compile(r'^https?://(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$')]
allowed_origins.extend(origin.strip() for origin in os.environ.get('QUIZ_CORS_ORIGINS', '').split(',')
                       if origin.strip().startswith(('https://', 'http://')))
CORS(app, origins=allowed_origins)

_PUBLIC_FILES = frozenset({
    'index.html', 'admin.html', 'style.css', 'admin.css', 'script.js', 'admin.js',
    'questions.js', 'categories.js', 'hints.js', 'settings.js', 'audio.js', 'sunset-walk.mp3',
})


@app.after_request
def response_headers(response):
    response.headers['X-Content-Type-Options'] = 'nosniff'
    response.headers['Referrer-Policy'] = 'strict-origin-when-cross-origin'
    if request.path.startswith('/admin/'):
        response.headers['Cache-Control'] = 'no-store'
    return response


_SCHEMA_NAME_RE = re.compile(r'^[A-Za-z_][A-Za-z0-9_]*$')
_db_initialized = False
_db_init_lock = threading.Lock()


class DatabaseConfigError(RuntimeError):
    """Raised when required database configuration is missing or invalid."""


def get_db_schema():
    schema = (os.environ.get('DB_SCHEMA') or 'bible_quiz').strip()
    if not _SCHEMA_NAME_RE.match(schema):
        raise DatabaseConfigError(f"Invalid DB_SCHEMA identifier: {schema!r}")
    return schema


def table_name(name):
    return f'"{get_db_schema()}"."{name}"'


def normalize_database_url(raw_url):
    url = (raw_url or '').strip()
    if not url:
        raise DatabaseConfigError('DATABASE_URL is not configured')

    if url.startswith('postgres://'):
        url = 'postgresql://' + url[len('postgres://'):]

    # Percent-encode userinfo credentials safely so special characters like '@' or '#' in passwords don't break urlparse/libpq
    if '://' in url and '@' in url:
        scheme, rest = url.split('://', 1)
        if '@' in rest:
            creds, host_part = rest.rsplit('@', 1)
            if ':' in creds:
                user, password = creds.split(':', 1)
                creds = f"{quote(unquote(user), safe='')}:{quote(unquote(password), safe='')}"
            else:
                creds = quote(unquote(creds), safe='')
            url = f"{scheme}://{creds}@{host_part}"

    parsed = urlparse(url)
    host = (parsed.hostname or '').lower()
    query = dict(parse_qsl(parsed.query, keep_blank_values=True))

    # Enforce SSL for remote Postgres hosts (e.g., Supabase/Render) if omitted
    if host and host not in ('localhost', '127.0.0.1', '::1') and 'sslmode' not in query:
        query['sslmode'] = 'require'
        url = urlunparse(parsed._replace(query=urlencode(query)))

    return url


def log_startup_config_warnings():
    missing = [
        name for name in ('DATABASE_URL', 'ADMIN_KEY', 'ADMIN_PASSWORD_HASH')
        if not os.environ.get(name)
    ]
    if missing:
        logger.warning(
            'Missing environment variables (%s); static quiz will still load, '
            'but affected API endpoints will be unavailable.',
            ', '.join(missing)
        )


def get_db_connection():
    dsn = normalize_database_url(os.environ.get('DATABASE_URL'))
    return psycopg2.connect(dsn, connect_timeout=10)


def _create_schema_and_tables(cur):
    schema = get_db_schema()
    pending_table = table_name('pending_questions')
    reports_table = table_name('reports')
    feedback_table = table_name('feedback')

    cur.execute(f'CREATE SCHEMA IF NOT EXISTS "{schema}"')
    cur.execute(f'''
        CREATE TABLE IF NOT EXISTS {pending_table} (
            id SERIAL PRIMARY KEY,
            question TEXT,
            option_a TEXT,
            option_b TEXT,
            option_c TEXT,
            option_d TEXT,
            correct_index INTEGER,
            category TEXT,
            reference TEXT,
            fact TEXT,
            difficulty TEXT DEFAULT 'NORMAL',
            status TEXT DEFAULT 'PENDING'
        )
    ''')
    cur.execute(f"ALTER TABLE {pending_table} ADD COLUMN IF NOT EXISTS difficulty TEXT DEFAULT 'NORMAL'")
    cur.execute(f'''
        CREATE TABLE IF NOT EXISTS {reports_table} (
            id SERIAL PRIMARY KEY,
            question_id INTEGER,
            question_text TEXT,
            reason TEXT,
            status TEXT DEFAULT 'OPEN',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    ''')
    cur.execute(f'''
        CREATE TABLE IF NOT EXISTS {feedback_table} (
            id SERIAL PRIMARY KEY,
            type TEXT DEFAULT 'BUG',
            message TEXT,
            context_text TEXT,
            status TEXT DEFAULT 'OPEN',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    ''')


def init_db():
    conn = get_db_connection()
    try:
        with conn.cursor() as cur:
            _create_schema_and_tables(cur)
        conn.commit()
        logger.info('Postgres database initialized (schema=%s)', get_db_schema())
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def ensure_db_initialized():
    """Initialize schema and tables lazily so import/startup never blocks Gunicorn port binding."""
    global _db_initialized
    if _db_initialized:
        return

    with _db_init_lock:
        if _db_initialized:
            return
        init_db()
        _db_initialized = True


@contextmanager
def db_cursor(dict_cursor=False, commit=False):
    ensure_db_initialized()
    conn = get_db_connection()
    cursor_factory = RealDictCursor if dict_cursor else None
    cur = conn.cursor(cursor_factory=cursor_factory)
    try:
        yield cur
        if commit:
            conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        cur.close()
        conn.close()


def require_admin():
    admin_key = os.environ.get('ADMIN_KEY')
    if not admin_key:
        return False
    incoming_key = request.headers.get('Admin-Key')
    if not incoming_key:
        return False
    return hmac.compare_digest(incoming_key.encode('utf-8'), admin_key.encode('utf-8'))


def verify_admin_password(password):
    password_hash = os.environ.get('ADMIN_PASSWORD_HASH')
    if not password_hash:
        logger.error('ADMIN_PASSWORD_HASH is not configured')
        return False
    return check_password_hash(password_hash, password)


# Keep the aliases in sync with categories.js while legacy rows remain in use.
_HEBREW_SCRIPTURES = 'Hebrew-Aramaic Scriptures'
_GREEK_SCRIPTURES = 'Christian Greek Scriptures'
_CATEGORY_ALIASES = {
    '': 'ALL',
    'all': 'ALL',
    'old testament': _HEBREW_SCRIPTURES,
    'hebrew scriptures': _HEBREW_SCRIPTURES,
    _HEBREW_SCRIPTURES.lower(): _HEBREW_SCRIPTURES,
    'new testament': _GREEK_SCRIPTURES,
    'greek scriptures': _GREEK_SCRIPTURES,
    _GREEK_SCRIPTURES.lower(): _GREEK_SCRIPTURES,
}


def normalize_scripture_category(value):
    if value is None:
        return 'ALL'
    if not isinstance(value, str):
        return None
    return _CATEGORY_ALIASES.get(' '.join(value.lower().split()))


def row_to_quiz_question(row):
    return {
        'id': row.get('id'),
        'question': row.get('question') or '',
        'options': [
            row.get('option_a') or '',
            row.get('option_b') or '',
            row.get('option_c') or '',
            row.get('option_d') or ''
        ],
        'correct': int(row.get('correct_index') or 0),
        'category': normalize_scripture_category(row.get('category')) or row.get('category'),
        'reference': row.get('reference') or '',
        'fact': row.get('fact') or '',
        'difficulty': row.get('difficulty') or 'NORMAL'
    }


@app.errorhandler(DatabaseConfigError)
@app.errorhandler(psycopg2.Error)
def handle_database_error(exc):
    logger.error('Database error during request: %s', exc)
    return jsonify({'message': 'Database service temporarily unavailable'}), 503


log_startup_config_warnings()


@app.route('/')
def index():
    return public_file('index.html')


@app.route('/<filename>')
def public_file(filename):
    if filename not in _PUBLIC_FILES:
        abort(404)
    return send_from_directory(parent_dir, filename)


@app.route('/health', methods=['GET'])
def health_check():
    try:
        ensure_db_initialized()
        conn = get_db_connection()
        try:
            with conn.cursor() as cur:
                cur.execute('SELECT 1')
                cur.fetchone()
        finally:
            conn.close()
        return jsonify({
            'status': 'ok',
            'database': 'connected',
            'schema': get_db_schema()
        }), 200
    except (DatabaseConfigError, psycopg2.Error) as exc:
        logger.warning('Health check database probe failed: %s', exc)
        return jsonify({
            'status': 'degraded',
            'database': 'unavailable'
        }), 200


def json_fields():
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else {}


def text_field(data, name, limit, default=''):
    value = data.get(name, default)
    if not isinstance(value, str) or len(value) > limit:
        raise ValueError(f'{name} must be text of at most {limit} characters')
    return value.strip()


def valid_answer_index(value):
    if isinstance(value, str) and value in ('0', '1', '2', '3'):
        value = int(value)
    if type(value) is not int or not 0 <= value <= 3:
        raise ValueError('Choose a valid correct answer')
    return value


def question_fields(data, options, correct):
    category = normalize_scripture_category(data.get('category'))
    if category is None:
        raise ValueError('Choose a valid scripture category')
    question = text_field(data, 'question', 1000)
    if not question:
        raise ValueError('Question is required')
    if not isinstance(options, list) or len(options) != 4 or any(
            not isinstance(option, str) or not option.strip() or len(option) > 500 for option in options):
        raise ValueError('Provide four non-empty answer choices of up to 500 characters')
    clean = [option.strip() for option in options]
    if len({option.casefold() for option in clean}) != 4:
        raise ValueError('Answer choices must be distinct')
    difficulty = text_field(data, 'difficulty', 12, 'NORMAL').upper()
    if difficulty not in ('NORMAL', 'HARD'):
        raise ValueError('Choose a valid difficulty')
    return (question, *clean, valid_answer_index(correct), category,
            text_field(data, 'reference', 400), text_field(data, 'fact', 2000), difficulty)


@app.route('/add-question', methods=['POST'])
def add_question():
    data = json_fields()
    try:
        fields = question_fields(data, data.get('options'), data.get('correct'))
    except ValueError as exc:
        return jsonify({'message': str(exc)}), 400

    with db_cursor(commit=True) as cur:
        cur.execute(f'''
            INSERT INTO {table_name('pending_questions')}
            (question, option_a, option_b, option_c, option_d, correct_index, category, reference, fact, difficulty, status)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        ''', (*fields, 'PENDING'))
    return jsonify({'status': 'success', 'message': 'Saved for admin review'}), 201


@app.route('/questions/live', methods=['GET'])
def get_live_questions():
    with db_cursor(dict_cursor=True) as cur:
        cur.execute(
            f"SELECT * FROM {table_name('pending_questions')} "
            "WHERE UPPER(COALESCE(status, '')) = 'APPROVED' ORDER BY id ASC"
        )
        rows = cur.fetchall()
    return jsonify([row_to_quiz_question(r) for r in rows])


@app.route('/report-question', methods=['POST'])
def report_question():
    data = json_fields()
    try:
        reason = text_field(data, 'reason', 2000)
        question_text = text_field(data, 'question_text', 1000)
    except ValueError as exc:
        return jsonify({'message': str(exc)}), 400
    question_id = data.get('id', 0)
    if type(question_id) is not int or not 0 <= question_id <= 2147483647:
        return jsonify({'message': 'Invalid question ID'}), 400
    if not reason:
        return jsonify({'message': 'Reason is required'}), 400

    with db_cursor(commit=True) as cur:
        cur.execute(f'''
            INSERT INTO {table_name('reports')} (question_id, question_text, reason, status)
            VALUES (%s, %s, %s, %s)
        ''', (question_id, question_text, reason, 'OPEN'))
    return jsonify({'message': 'Report submitted'}), 201


@app.route('/feedback', methods=['POST'])
def submit_feedback():
    data = json_fields()
    try:
        feedback_type = text_field(data, 'type', 32, 'BUG').upper()
        message = text_field(data, 'message', 3000)
        context_text = text_field(data, 'context_text', 5000)
    except ValueError as exc:
        return jsonify({'message': str(exc)}), 400

    if feedback_type not in ('BUG', 'SUGGESTION'):
        feedback_type = 'BUG'

    if not message:
        return jsonify({'message': 'Feedback message is required'}), 400

    with db_cursor(commit=True) as cur:
        cur.execute(f'''
            INSERT INTO {table_name('feedback')} (type, message, context_text, status)
            VALUES (%s, %s, %s, %s)
        ''', (feedback_type, message, context_text, 'OPEN'))
    return jsonify({'message': 'Feedback submitted'}), 201


@app.route('/admin/login', methods=['POST'])
def admin_login():
    data = json_fields()
    password = data.get('password', '')
    if not isinstance(password, str) or len(password) > 512 or not verify_admin_password(password):
        return jsonify({'message': 'Invalid password'}), 401
    admin_key = os.environ.get('ADMIN_KEY')
    if not admin_key:
        return jsonify({'message': 'Admin key is not configured'}), 503
    return jsonify({'admin_key': admin_key})


@app.route('/admin/questions', methods=['GET'])
def get_questions():
    if not require_admin():
        return jsonify({'message': 'Unauthorized'}), 401

    with db_cursor(dict_cursor=True) as cur:
        cur.execute(f"SELECT * FROM {table_name('pending_questions')} ORDER BY id DESC")
        rows = cur.fetchall()
    return jsonify(rows)


@app.route('/admin/edit/<int:q_id>', methods=['POST'])
def edit_question(q_id):
    if not require_admin():
        return jsonify({'message': 'Unauthorized'}), 401

    data = json_fields()
    try:
        fields = question_fields(data, [data.get(f'option_{letter}') for letter in 'abcd'], data.get('correct_index'))
    except ValueError as exc:
        return jsonify({'message': str(exc)}), 400
    with db_cursor(commit=True) as cur:
        cur.execute(f'''
            UPDATE {table_name('pending_questions')}
            SET question = %s,
                option_a = %s,
                option_b = %s,
                option_c = %s,
                option_d = %s,
                correct_index = %s,
                category = %s,
                reference = %s,
                fact = %s,
                difficulty = %s
            WHERE id = %s
        ''', (*fields, q_id))
    return jsonify({'message': 'Question updated'})


@app.route('/admin/approve/<int:q_id>', methods=['POST'])
def approve_question(q_id):
    if not require_admin():
        return jsonify({'message': 'Unauthorized'}), 401

    with db_cursor(commit=True) as cur:
        cur.execute(
            f"UPDATE {table_name('pending_questions')} SET status = 'APPROVED' WHERE id = %s",
            (q_id,)
        )
    return jsonify({'message': 'Question approved'})


@app.route('/admin/delete/<int:q_id>', methods=['DELETE'])
def delete_question(q_id):
    if not require_admin():
        return jsonify({'message': 'Unauthorized'}), 401

    with db_cursor(commit=True) as cur:
        cur.execute(f"DELETE FROM {table_name('pending_questions')} WHERE id = %s", (q_id,))
    return jsonify({'message': 'Deleted from Postgres'})


@app.route('/admin/reports', methods=['GET'])
def get_reports():
    if not require_admin():
        return jsonify({'message': 'Unauthorized'}), 401

    with db_cursor(dict_cursor=True) as cur:
        cur.execute(f"SELECT * FROM {table_name('reports')} ORDER BY created_at DESC, id DESC")
        rows = cur.fetchall()
    return jsonify(rows)


@app.route('/admin/resolve-report/<int:report_id>', methods=['POST'])
def resolve_report(report_id):
    if not require_admin():
        return jsonify({'message': 'Unauthorized'}), 401

    with db_cursor(commit=True) as cur:
        cur.execute(
            f"UPDATE {table_name('reports')} SET status = 'RESOLVED' WHERE id = %s",
            (report_id,)
        )
    return jsonify({'message': 'Report resolved'})


@app.route('/admin/delete-report/<int:report_id>', methods=['DELETE'])
def delete_report(report_id):
    if not require_admin():
        return jsonify({'message': 'Unauthorized'}), 401

    with db_cursor(commit=True) as cur:
        cur.execute(f"DELETE FROM {table_name('reports')} WHERE id = %s", (report_id,))
    return jsonify({'message': 'Report deleted'})


@app.route('/admin/feedback', methods=['GET'])
def get_feedback():
    if not require_admin():
        return jsonify({'message': 'Unauthorized'}), 401

    with db_cursor(dict_cursor=True) as cur:
        cur.execute(f"SELECT * FROM {table_name('feedback')} ORDER BY created_at DESC, id DESC")
        rows = cur.fetchall()
    return jsonify(rows)


@app.route('/admin/resolve-feedback/<int:feedback_id>', methods=['POST'])
def resolve_feedback(feedback_id):
    if not require_admin():
        return jsonify({'message': 'Unauthorized'}), 401

    with db_cursor(commit=True) as cur:
        cur.execute(
            f"UPDATE {table_name('feedback')} SET status = 'RESOLVED' WHERE id = %s",
            (feedback_id,)
        )
    return jsonify({'message': 'Feedback resolved'})


@app.route('/admin/delete-feedback/<int:feedback_id>', methods=['DELETE'])
def delete_feedback(feedback_id):
    if not require_admin():
        return jsonify({'message': 'Unauthorized'}), 401

    with db_cursor(commit=True) as cur:
        cur.execute(f"DELETE FROM {table_name('feedback')} WHERE id = %s", (feedback_id,))
    return jsonify({'message': 'Feedback deleted'})


if __name__ == '__main__':
    app.run(host='0.0.0.0', port=int(os.environ.get('PORT', 5000)), debug=False)
