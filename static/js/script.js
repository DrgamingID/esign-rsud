const pdfjsLib = window['pdfjs-dist/build/pdf'];
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.4.120/pdf.worker.min.js';

let pdfDoc = null, pageNum = 1, scale = 1.0;
const canvas = document.getElementById('pdf-canvas'), ctx = canvas.getContext('2d');
const dropZone = document.getElementById('drop-zone');
const marker = document.getElementById('floating-sig');

// --- 1. SIGNATURE LOGIC (SINKRONISASI KURSOR) ---
const sigCanvas = document.getElementById('sig-draw');
const sctx = sigCanvas.getContext('2d');
let drawing = false;

// Fix Koordinat: Memastikan goresan tepat di ujung mouse
function getMousePos(canvasDom, mouseEvent) {
    const rect = canvasDom.getBoundingClientRect();
    const scaleX = canvasDom.width / rect.width;
    const scaleY = canvasDom.height / rect.height;
    return {
        x: (mouseEvent.clientX - rect.left) * scaleX,
        y: (mouseEvent.clientY - rect.top) * scaleY
    };
}

sigCanvas.onmousedown = (e) => {
    drawing = true;
    const pos = getMousePos(sigCanvas, e);
    sctx.beginPath();
    sctx.moveTo(pos.x, pos.y);
};

sigCanvas.onmousemove = (e) => {
    if(!drawing) return;
    const pos = getMousePos(sigCanvas, e);
    sctx.lineWidth = 2.5; sctx.lineCap = 'round'; sctx.strokeStyle = '#2d3748';
    sctx.lineTo(pos.x, pos.y); sctx.stroke();
};

sigCanvas.onmouseup = () => { drawing = false; updatePreview(); };
function clearSig() { sctx.clearRect(0,0,sigCanvas.width,sigCanvas.height); marker.style.display='none'; }
function updatePreview() { document.getElementById('sig-preview-img').src = sigCanvas.toDataURL('image/png'); }

// --- 2. UPLOAD & DRAG DROP LOGIC ---
function triggerFile() { if(!pdfDoc) document.getElementById('pdf-upload').click(); }

dropZone.ondragover = (e) => { e.preventDefault(); if(!pdfDoc) dropZone.classList.add('drag-over'); };
dropZone.ondragleave = () => dropZone.classList.remove('drag-over');
dropZone.ondrop = (e) => {
    e.preventDefault(); dropZone.classList.remove('drag-over');
    const file = e.dataTransfer.files[0];
    if(file && file.type === "application/pdf") {
        document.getElementById('pdf-upload').files = e.dataTransfer.files;
        handleFileSelect(file);
    }
};

// Fungsi pembantu konversi byte ke format terbaca
function formatBytes(bytes, decimals = 2) {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const dm = decimals < 0 ? 0 : decimals;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

/* --- Perbaikan Fungsi handleFileSelect --- */
function handleFileSelect(file) {
    if(!file) return;

    // Tampilkan Nama & Ukuran File di Badge
    const fileNameBadge = document.getElementById('active-filename');
    const sizeFormatted = formatBytes(file.size);
    
    fileNameBadge.innerHTML = `
        <span>📄 ${file.name}</span>
        <span class="file-size">${sizeFormatted}</span>
    `;
    fileNameBadge.classList.remove('hidden');

    document.getElementById('loading-overlay').style.display = 'flex';
    
    const reader = new FileReader();
    reader.onload = function() {
        const typedarray = new Uint8Array(this.result);
        pdfjsLib.getDocument(typedarray).promise.then(pdf => {
            pdfDoc = pdf;
            document.getElementById('placeholder-text').classList.add('hidden');
            document.getElementById('pdf-render-area').classList.remove('hidden');
            document.getElementById('nav-section').classList.remove('hidden');
            renderPage(pageNum);
            
            setTimeout(() => {
                document.getElementById('loading-overlay').style.display = 'none';
            }, 500);
        });
    };
    reader.readAsArrayBuffer(file);
}

function renderPage(num) {
    pdfDoc.getPage(num).then(page => {
        const viewport = page.getViewport({ scale: 1.2 });
        canvas.height = viewport.height; canvas.width = viewport.width;
        scale = 1.2;
        page.render({ canvasContext: ctx, viewport: viewport });
        document.getElementById('page-info').innerText = `${num} / ${pdfDoc.numPages}`;
    });
}

function changePage(delta) {
    if (!pdfDoc || pageNum + delta < 1 || pageNum + delta > pdfDoc.numPages) return;
    pageNum += delta; renderPage(pageNum);
    marker.style.display = 'none';
}

// --- 3. DRAG & DROP POSISI TANDA TANGAN (HALUS) ---
let isDragging = false;
let startX, startY, initialX, initialY;

marker.onmousedown = (e) => {
    isDragging = true;
    startX = e.clientX;
    startY = e.clientY;
    initialX = marker.offsetLeft;
    initialY = marker.offsetTop;
    marker.style.cursor = 'grabbing';
    e.stopPropagation(); // Mencegah klik tembus ke PDF
};

window.onmousemove = (e) => {
    if (!isDragging) return;
    const deltaX = e.clientX - startX;
    const deltaY = e.clientY - startY;
    marker.style.left = (initialX + deltaX) + 'px';
    marker.style.top = (initialY + deltaY) + 'px';
};

window.onmouseup = () => { isDragging = false; marker.style.cursor = 'move'; };

// Menentukan posisi awal klik
document.getElementById('pdf-render-area').onclick = (e) => {
    if(e.target.id !== 'pdf-canvas') return;
    if(marker.style.display === 'block') return; // Gunakan drag jika sudah ada

    marker.style.display = 'block';
    marker.style.left = (e.offsetX - 60) + 'px';
    marker.style.top = (e.offsetY - 30) + 'px';
    marker.style.width = '120px'; marker.style.height = '60px';
    updatePreview();
};

// --- 4. SUBMIT ---
async function submitSign() {
    const fileInput = document.getElementById('pdf-upload');
    const btn = document.getElementById('btn-submit');
    const statusMsg = document.getElementById('status-msg');

    if(!pdfDoc || marker.style.display === 'none') return alert("Pilih PDF dan tentukan posisi TTE!");

    btn.classList.add('loading');
    statusMsg.style.display = 'block';
    statusMsg.innerText = "Mengenkripsi Dokumen...";

    const formData = new FormData();
    formData.append('pdf', fileInput.files[0]);
    formData.append('signature_img', sigCanvas.toDataURL('image/png'));
    formData.append('page_num', pageNum);
    formData.append('x', marker.offsetLeft / scale);
    formData.append('y', marker.offsetTop / scale);
    formData.append('w', marker.offsetWidth / scale);
    formData.append('h', marker.offsetHeight / scale);
    formData.append('qr_required', document.getElementById('add-qr').checked);

    try {
        const res = await fetch('/process_pdf', { method: 'POST', body: formData });
        if(res.ok) {
            const blob = await res.blob();
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url; a.download = "RSUD_Sekarwangi_Verified.pdf"; a.click();
            statusMsg.innerText = "✅ Berhasil Diunduh";
        }
    } catch (err) { alert("Error!"); }
    finally { btn.classList.remove('loading'); }
}

// --- LOGIKA DARK MODE ---
const darkModeToggle = document.getElementById('dark-mode-toggle');
const body = document.body;

// Cek apakah user sebelumnya sudah set mode gelap
if (localStorage.getItem('theme') === 'dark') {
    body.classList.add('dark-mode');
    darkModeToggle.innerText = '☀️ Mode Terang';
}

darkModeToggle.addEventListener('click', () => {
    body.classList.toggle('dark-mode');
    
    if (body.classList.contains('dark-mode')) {
        localStorage.setItem('theme', 'dark');
        darkModeToggle.innerText = '☀️ Mode Terang';
    } else {
        localStorage.setItem('theme', 'light');
        darkModeToggle.innerText = '🌙 Mode Gelap';
    }
    
    // Render ulang PDF agar skala tetap pas jika ada perubahan layout
    if (pdfDoc) renderPage(pageNum);
});