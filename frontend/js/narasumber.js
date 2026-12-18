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
const submitBtn = document.getElementById("submitBtn");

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
                "Belum ada passcode admin. Buat passcode admin awal (minimal 8 karakter) untuk melindungi input jadwal narasumber.";
            authLabel.textContent = "Buat Passcode Admin Baru";
            adminPasscodeInput.autocomplete = "new-password";
            authSubmitBtn.textContent = "Simpan & Masuk Admin";
        } else {
            authMode = "login";
            authInfo.textContent =
                "Halaman ini dilindungi. Masukkan passcode admin untuk menyimpan jadwal narasumber.";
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
    document.getElementById("status").textContent = "";
    checkAdminStatus();
});

document
    .getElementById("narasumberForm")
    .addEventListener("submit", async function (e) {
        e.preventDefault();

        const status = document.getElementById("status");
        submitBtn.disabled = true;
        status.textContent = "⏳ Menyimpan data...";

        try {
            const nama = document.getElementById("nama").value.trim();
            const judul = document.getElementById("judul").value.trim();
            const tanggal = document.getElementById("tanggal").value;
            const tempat = document.getElementById("tempat").value.trim();
            const waktu = document.getElementById("waktu").value.trim();

            const response = await fetch("/api/narasumber", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: "Bearer " + adminToken,
                },
                body: JSON.stringify({
                    nama: nama,
                    judul: judul,
                    tanggal: tanggal,
                    tempat: tempat,
                    waktu: waktu,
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
                status.textContent = "✅ Jadwal berhasil disimpan";
                document.getElementById("narasumberForm").reset();
            } else {
                status.textContent = "❌ " + (result.error || "Gagal menyimpan");
            }
        } catch (err) {
            status.textContent =
                "❌ " + (err && err.message ? err.message : "Terjadi kesalahan");
        }

        submitBtn.disabled = false;
    });

checkAdminStatus();
