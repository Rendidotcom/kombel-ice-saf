"use strict";

const emailInput = document.getElementById("email");
const message = document.getElementById("message");
const button = document.getElementById("downloadBtn");

function isSafeDownloadUrl(rawUrl) {
    if (typeof rawUrl !== "string") return false;
    try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== "https:") return false;
        const host = parsed.hostname.toLowerCase();
        return (
            host === "drive.google.com" ||
            host === "docs.google.com" ||
            host.endsWith(".googleusercontent.com")
        );
    } catch {
        return false;
    }
}

function showErrorMessage(text) {
    message.className = "error";
    message.textContent = text;
}

function showSuccessGreeting(nama) {
    message.className = "success";
    message.textContent = "";

    const haloText = document.createTextNode("Halo ");
    const boldName = document.createElement("b");
    boldName.textContent = nama || "Peserta";
    const br1 = document.createElement("br");
    const line2 = document.createTextNode("Sertifikat berhasil dibuat.");
    const br2 = document.createElement("br");
    const line3 = document.createTextNode("Mengunduh PDF...");

    message.appendChild(haloText);
    message.appendChild(boldName);
    message.appendChild(br1);
    message.appendChild(line2);
    message.appendChild(br2);
    message.appendChild(line3);
}

async function downloadCertificate() {
    const email = emailInput.value.trim();

    message.className = "";
    message.textContent = "";

    if (email === "") {
        showErrorMessage("Silakan masukkan email peserta.");
        emailInput.focus();
        return;
    }

    button.disabled = true;
    message.className = "success";
    message.textContent = "Sedang membuat sertifikat...";

    try {
        const response = await fetch(
            "/api/certificate?email=" + encodeURIComponent(email)
        );
        const result = await response.json();

        if (!result.success) {
            showErrorMessage(result.message || "Sertifikat tidak ditemukan.");
            button.disabled = false;
            return;
        }

        if (!isSafeDownloadUrl(result.url)) {
            showErrorMessage("Tautan sertifikat tidak valid.");
            button.disabled = false;
            return;
        }

        showSuccessGreeting(result.nama);

        setTimeout(function () {
            window.location.assign(result.url);
        }, 700);
    } catch {
        showErrorMessage("Terjadi kesalahan saat menghubungi server.");
    }

    button.disabled = false;
}

button.addEventListener("click", downloadCertificate);

emailInput.addEventListener("keypress", function (e) {
    if (e.key === "Enter") {
        downloadCertificate();
    }
});
