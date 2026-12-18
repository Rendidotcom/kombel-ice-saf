"use strict";

const FORM_URL =
    "https://docs.google.com/forms/d/e/1FAIpQLSdNOC8FuXcupj0QU-Y-TP-w4IncAKSPsCiN8gt_sGXZaa6XaQ/viewform";

const FALLBACK_IMAGE = "https://placehold.co/600x800?text=No+Flyer";

const grid = document.getElementById("flyerGrid");
const modal = document.getElementById("modal");
const modalImg = document.getElementById("modalImg");

function isValidDriveFileId(fileId) {
    return typeof fileId === "string" && /^[a-zA-Z0-9_-]{5,120}$/.test(fileId);
}

function showEmptyState(text) {
    grid.textContent = "";
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = text;
    grid.appendChild(empty);
}

function createInfoParagraph(label, value) {
    const p = document.createElement("p");
    const bold = document.createElement("b");
    bold.textContent = label;
    p.appendChild(bold);
    p.appendChild(document.createElement("br"));
    p.appendChild(document.createTextNode(value || "-"));
    return p;
}

function formatDate(rawDate) {
    if (!rawDate) return "-";
    const parsed = new Date(rawDate);
    if (Number.isNaN(parsed.getTime())) return String(rawDate);
    return parsed.toLocaleDateString("id-ID");
}

async function loadFlyers() {
    try {
        const res = await fetch("/api/flyers");
        const data = await res.json();

        if (!res.ok) {
            showEmptyState((data && data.error) || "Gagal memuat data.");
            return;
        }

        if (!Array.isArray(data)) {
            showEmptyState("Data API tidak valid.");
            return;
        }

        if (data.length === 0) {
            showEmptyState("Belum ada flyer.");
            return;
        }

        data.sort(function (a, b) {
            return new Date(b.tanggal).getTime() - new Date(a.tanggal).getTime();
        });

        grid.textContent = "";

        data.forEach(function (item) {
            const hasValidId = isValidDriveFileId(item.fileId);
            const image = hasValidId
                ? "https://drive.google.com/thumbnail?id=" + encodeURIComponent(item.fileId) + "&sz=w1600"
                : FALLBACK_IMAGE;

            const card = document.createElement("div");
            card.className = "card";

            const img = document.createElement("img");
            img.src = image;
            img.alt = item.judul ? "Flyer " + item.judul : "Flyer Kegiatan";
            img.loading = "lazy";
            img.referrerPolicy = "no-referrer";
            img.addEventListener("error", function () {
                if (img.src !== FALLBACK_IMAGE) {
                    img.src = FALLBACK_IMAGE;
                }
            });
            img.addEventListener("click", function () {
                if (hasValidId) {
                    modalImg.src =
                        "https://drive.google.com/thumbnail?id=" +
                        encodeURIComponent(item.fileId) +
                        "&sz=w2500";
                    modal.classList.add("show");
                }
            });
            card.appendChild(img);

            const content = document.createElement("div");
            content.className = "content";

            const title = document.createElement("h3");
            title.textContent = item.judul || "Kegiatan ICE SAF";
            content.appendChild(title);

            content.appendChild(createInfoParagraph("Pemateri", item.nama));
            content.appendChild(createInfoParagraph("Tanggal", formatDate(item.tanggal)));
            content.appendChild(createInfoParagraph("Tempat", item.tempat));
            content.appendChild(createInfoParagraph("Waktu", item.waktu));

            card.appendChild(content);

            const btn = document.createElement("a");
            btn.className = "btn";
            btn.href = FORM_URL;
            btn.target = "_blank";
            btn.rel = "noopener noreferrer";
            btn.textContent = "Daftar Sekarang";
            card.appendChild(btn);

            grid.appendChild(card);
        });
    } catch {
        showEmptyState("Gagal memuat data.");
    }
}

modal.addEventListener("click", function () {
    modal.classList.remove("show");
});

loadFlyers();
