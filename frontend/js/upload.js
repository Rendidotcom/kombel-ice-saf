"use strict";

let adminToken = "";
let authMode = "login";

const authSection = document.getElementById("authSection");
const protectedSection = document.getElementById("protectedSection");
const authInfo = document.getElementById("authInfo");
const authForm = document.getElementById("authForm");
const authLabel = document.getElementById("authLabel");
const adminPasscodeInput = document.getElementById("adminPasscode");
const authSubmitBtn = document.getElementById("authSubmitBtn");
const authStatus = document.getElementById("authStatus");
const logoutBtn = document.getElementById("logoutBtn");

const form = document.getElementById("uploadForm");
const status = document.getElementById("status");
const submitBtn = document.getElementById("submitBtn");
const resultBox = document.getElementById("resultBox");
const backBtn = document.getElementById("backBtn");
const viewBtn = document.getElementById("viewBtn");
const downloadBtn = document.getElementById("downloadBtn");

function updateAuthUI() {
    if (adminToken) {
        authSection.classList.add("hidden");
        protectedSection.classList.remove("hidden");
    } else {
        authSection.classList.remove("hidden");
        protectedSection.classList.add("hidden");
    }
}

async function checkAdminStatus() {
    authStatus.textContent = "";
    try {
        const res = await fetch("/api/admin/status");
        const data = await res.json();
        if (data.mode === "unclaimed") {
            authMode = "setup";
            authInfo.textContent =
                "Belum ada passcode admin. Buat passcode admin awal (minimal 8 karakter) untuk melindungi halaman upload flyer.";
            authLabel.textContent = "Buat Passcode Admin Baru";
            adminPasscodeInput.autocomplete = "new-password";
            authSubmitBtn.textContent = "Simpan & Masuk Admin";
        } else {
            authMode = "login";
            authInfo.textContent =
                "Halaman ini dilindungi. Masukkan passcode admin untuk mengunggah flyer.";
            authLabel.textContent = "Passcode Admin";
            adminPasscodeInput.autocomplete = "current-password";
            authSubmitBtn.textContent = "Masuk Admin";
        }
    } catch {
        authInfo.textContent = "Gagal memeriksa status admin dari server.";
    }
    updateAuthUI();
}

authForm.addEventListener("submit", async function (e) {
    e.preventDefault();
    const passcode = adminPasscodeInput.value;
    if (!passcode) return;

    authSubmitBtn.disabled = true;
    authStatus.textContent = "⏳ Memverifikasi...";

    try {
        const endpoint = authMode === "setup" ? "/api/admin/setup" : "/api/admin/login";
        const res = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ passcode: passcode }),
        });
        const result = await res.json();
        if (res.ok && result.success && result.token) {
            adminToken = result.token;
            adminPasscodeInput.value = "";
            authStatus.textContent = "";
            updateAuthUI();
        } else {
            authStatus.textContent = "❌ " + (result.error || "Autentikasi gagal.");
            if (res.status === 409) {
                await checkAdminStatus();
            }
        }
    } catch {
        authStatus.textContent = "❌ Gagal menghubungi server autentikasi.";
    }

    authSubmitBtn.disabled = false;
});

logoutBtn.addEventListener("click", function () {
    adminToken = "";
    status.textContent = "";
    resultBox.style.display = "none";
    checkAdminStatus();
});

form.addEventListener("submit", async function (e) {
    e.preventDefault();

    try {
        submitBtn.disabled = true;
        status.textContent = "⏳ Mengupload flyer...";

        const nama = document.getElementById("nama").value.trim();
        const tanggal = document.getElementById("tanggal").value;
        const foto = document.getElementById("foto").files[0];

        if (!nama) {
            status.textContent = "❌ Nama pemateri wajib diisi";
            submitBtn.disabled = false;
            return;
        }

        if (!tanggal) {
            status.textContent = "❌ Tanggal wajib diisi";
            submitBtn.disabled = false;
            return;
        }

        if (!foto) {
            status.textContent = "❌ Pilih flyer terlebih dahulu";
            submitBtn.disabled = false;
            return;
        }

        if (foto.size > 5 * 1024 * 1024) {
            status.textContent = "❌ Ukuran file maksimal 5MB";
            submitBtn.disabled = false;
            return;
        }

        const base64 = await fileToBase64(foto);

        const response = await fetch("/api/upload-flyer", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: "Bearer " + adminToken,
            },
            body: JSON.stringify({
                nama: nama,
                tanggal: tanggal,
                photoName: foto.name,
                photoBase64: base64,
            }),
        });

        if (response.status === 401) {
            adminToken = "";
            status.textContent = "";
            await checkAdminStatus();
            authStatus.textContent = "❌ Sesi admin berakhir. Silakan login kembali.";
            submitBtn.disabled = false;
            return;
        }

        const result = await response.json();

        if (result.success) {
            status.textContent = "✅ Flyer berhasil diupload dan data diperbarui";
            resultBox.style.display = "block";
            form.reset();
        } else {
            status.textContent = "❌ " + (result.error || "Upload gagal");
        }
    } catch (err) {
        status.textContent = "❌ " + (err && err.message ? err.message : "Terjadi kesalahan");
    }

    submitBtn.disabled = false;
});

function fileToBase64(file) {
    return new Promise(function (resolve, reject) {
        const reader = new FileReader();
        reader.onload = function (e) {
            const result = e.target.result;
            resolve(String(result).split(",")[1]);
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

if (backBtn) {
    backBtn.onclick = function () {
        window.location.href = "flyers.html";
    };
}

if (viewBtn) {
    viewBtn.onclick = function () {
        window.location.href = "flyers.html";
    };
}

if (downloadBtn) {
    downloadBtn.onclick = function () {
        window.location.href = "index.html";
    };
}

checkAdminStatus();
