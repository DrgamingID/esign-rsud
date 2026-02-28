import os, base64, fitz, qrcode, datetime
import sqlite3
from io import BytesIO
from flask import Flask, request, jsonify, render_template, send_file, session, redirect, url_for, flash
from werkzeug.security import generate_password_hash, check_password_hash
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import rsa, padding

app = Flask(__name__, static_folder='static', template_folder='templates')
# Secret key wajib ada untuk fitur keamanan 'session' (Login)
app.secret_key = 'rahasia_rsud_sekarwangi_super_aman' 

UPLOAD_FOLDER = 'temp_files'
os.makedirs(UPLOAD_FOLDER, exist_ok=True)

# --- KONFIGURASI DATABASE SQLITE ---
DB_NAME = 'sekarwangi.db'

# --- KONFIGURASI DATABASE SQLITE ---
DB_NAME = 'sekarwangi.db'

def init_db():
    conn = sqlite3.connect(DB_NAME)
    c = conn.cursor()
    # Buat tabel users jika belum ada
    c.execute('''CREATE TABLE IF NOT EXISTS users
                 (id INTEGER PRIMARY KEY AUTOINCREMENT,
                  username TEXT UNIQUE NOT NULL,
                  password TEXT NOT NULL,
                  role TEXT NOT NULL,
                  nama_lengkap TEXT NOT NULL)''')
    
    # DAFTAR AKUN BARU (Bisa kamu tambah sebanyak apapun di sini)
    # Format: ('username', 'password_mentah', 'Jabatan', 'Nama Lengkap')
    daftar_akun = [
        ('dr_pingu', 'admin123', 'Dokter Spesialis Penyakit Dalam', 'dr. Pingu, Sp.PD'),
        ('dr_andi', 'andi321', 'Dokter Spesialis Bedah', 'dr. Andi, Sp.B'),
        ('perawat_siti', 'siti123', 'Kepala Perawat', 'Ns. Siti Aminah, S.Kep'),
        ('admin_rs', 'rahasia', 'Admin Rekam Medis', 'Budi Santoso, S.Kom')
    ]

    # Looping untuk memasukkan semua akun ke database
    for username, raw_password, role, nama in daftar_akun:
        # Cek dulu apakah username ini sudah ada di database
        c.execute("SELECT * FROM users WHERE username=?", (username,))
        if not c.fetchone(): # Jika belum ada, baru kita masukkan
            # Enkripsi password sebelum disimpan
            hashed_pw = generate_password_hash(raw_password)
            c.execute("INSERT INTO users (username, password, role, nama_lengkap) VALUES (?, ?, ?, ?)", 
                      (username, hashed_pw, role, nama))
    
    conn.commit()
    conn.close()

# Jalankan inisialisasi database saat server menyala
init_db()


# --- SISTEM ROUTING & KEAMANAN ---

@app.route('/login', methods=['GET', 'POST'])
def login():
    # Jika sudah login, langsung lempar ke halaman utama
    if 'logged_in' in session:
        return redirect(url_for('index'))

    if request.method == 'POST':
        username = request.form['username']
        password = request.form['password']
        
        conn = sqlite3.connect(DB_NAME)
        c = conn.cursor()
        c.execute("SELECT * FROM users WHERE username=?", (username,))
        user = c.fetchone()
        conn.close()
        
        # Cek apakah user ada dan password (yang di-hash) cocok
        if user and check_password_hash(user[2], password): # index 2 adalah password
            session['logged_in'] = True
            session['username'] = user[1]
            session['role'] = user[3]
            session['nama'] = user[4]
            return redirect(url_for('index'))
        else:
            flash('Username atau Password salah!', 'danger')
            
    return render_template('login.html')

@app.route('/logout')
def logout():
    session.clear() # Hapus semua sesi akses
    return redirect(url_for('login'))

@app.route('/')
def index():
    # PROTEKSI: Jika belum login, paksa kembali ke halaman login
    if not session.get('logged_in'):
        return redirect(url_for('login'))
    
    # Kirim data user yang sedang login ke HTML
    return render_template('index.html', nama=session.get('nama'), role=session.get('role'))


# --- FITUR TTE (Sama seperti sebelumnya) ---
@app.route('/process_pdf', methods=['POST'])
def process_pdf():
    # Proteksi API
    if not session.get('logged_in'):
        return jsonify({"error": "Unauthorized"}), 401

    try:
        pdf_file = request.files['pdf']
        sig_data = request.form['signature_img']
        qr_required = request.form.get('qr_required') == 'true'
        target_page = int(request.form.get('page_num', 1)) - 1
        x, y, w, h = float(request.form['x']), float(request.form['y']), float(request.form['w']), float(request.form['h'])

        path = os.path.join(UPLOAD_FOLDER, "in.pdf")
        out = os.path.join(UPLOAD_FOLDER, "out.pdf")
        pdf_file.save(path)

        doc = fitz.open(path)
        page = doc[target_page]
        
        img_bytes = base64.b64decode(sig_data.split(",")[1])
        page.insert_image(fitz.Rect(x, y, x + w, y + h), stream=img_bytes)

        if qr_required:
            qr = qrcode.make(f"Verified Document by {session.get('nama')} - Date: {datetime.datetime.now()}")
            qr_io = BytesIO()
            qr.save(qr_io, format='PNG')
            page.insert_image(fitz.Rect(x+w-25, y+h-25, x+w+5, y+h+5), stream=qr_io.getvalue())

        # Metadata Audit mencatat NAMA DOKTER yang login
        doc.set_metadata({
            "author": f"RSUD Sekarwangi - {session.get('nama')}",
            "subject": "Dokumen Terverifikasi Digital",
            "creationDate": datetime.datetime.now().strftime("D:%Y%m%d%H%M%S")
        })

        doc.save(out)
        doc.close()
        return send_file(out, as_attachment=True)

    except Exception as e:
        return jsonify({"error": str(e)}), 500

# --- PANEL ADMIN (KHUSUS ADMIN REKAM MEDIS) ---

@app.route('/admin')
def admin_dashboard():
    # KUNCI PENGAMAN: Hanya role Admin yang bisa buka halaman ini
    if not session.get('logged_in') or session.get('role') != 'Admin Rekam Medis':
        flash('Akses ditolak! Anda bukan Admin.', 'danger')
        return redirect(url_for('index'))
    
    # Ambil semua data akun dari database (kecuali password)
    conn = sqlite3.connect(DB_NAME)
    c = conn.cursor()
    c.execute("SELECT id, username, nama_lengkap, role FROM users ORDER BY id DESC")
    users = c.fetchall()
    conn.close()
    
    return render_template('admin.html', users=users, nama=session.get('nama'))

@app.route('/admin/add', methods=['POST'])
def add_user():
    if session.get('role') != 'Admin Rekam Medis':
        return redirect(url_for('index'))
        
    username = request.form['username']
    password = request.form['password']
    nama_lengkap = request.form['nama_lengkap']
    role = request.form['role']
    
    hashed_pw = generate_password_hash(password)
    
    try:
        conn = sqlite3.connect(DB_NAME)
        c = conn.cursor()
        c.execute("INSERT INTO users (username, password, role, nama_lengkap) VALUES (?, ?, ?, ?)", 
                  (username, hashed_pw, role, nama_lengkap))
        conn.commit()
        flash(f'Akun {nama_lengkap} berhasil ditambahkan!', 'success')
    except sqlite3.IntegrityError:
        flash('Username sudah dipakai, gunakan yang lain.', 'danger')
    finally:
        conn.close()
        
    return redirect(url_for('admin_dashboard'))

@app.route('/admin/delete/<int:user_id>')
def delete_user(user_id):
    if session.get('role') != 'Admin Rekam Medis':
        return redirect(url_for('index'))
        
    conn = sqlite3.connect(DB_NAME)
    c = conn.cursor()
    c.execute("DELETE FROM users WHERE id=?", (user_id,))
    conn.commit()
    conn.close()
    
    flash('Akun berhasil dihapus.', 'success')
    return redirect(url_for('admin_dashboard'))

if __name__ == '__main__':
    app.run(debug=True)