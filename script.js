"use strict";

/* MOCHIBOX - script.js
   CONFIG -> ELEMENTS -> STATE -> HELPERS -> HOME -> NAVBAR
   -> HOSTING -> TOOLBAR -> CROP -> ADJUST -> BG REMOVAL -> MARKUP */


/* ========== CONFIG ========== */

const CONFIG = {
    // Your Cloudflare Worker (it holds the secret ImgBB key)
    UPLOAD_ENDPOINT: "https://mochibox-upload.subhothedev.workers.dev",
    // Only for the "Links stay online" message. Real expiry is set in worker.js
    LINK_LIFETIME_DAYS: 0,
    MAX_INPUT_BYTES: 25 * 1024 * 1024,   // biggest file the user can pick
    MAX_UPLOAD_BYTES: 5 * 1024 * 1024,   // biggest file sent to ImgBB
    MAX_UPLOAD_SIDE: 2000,               // longest side in pixels before shrinking
    UPLOADS_PER_MINUTE: 3,
    // SVG is left out on purpose: it can contain scripts
    ALLOWED_TYPES: ["image/png", "image/jpeg", "image/webp", "image/gif", "image/bmp", "image/avif"]
};

const EXTENSIONS = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/bmp": "bmp",
    "image/avif": "avif"
};

const TOOL_NAMES = {
    crop: "crop",
    adjust: "adjustments",
    "remove-bg": "background removal",
    markup: "markup"
};


/* ========== ELEMENTS ========== */

const $ = function (id) { return document.getElementById(id); };

const homeView = $("homeView");
const editView = $("editView");

const imageInput = $("imageInput");
const imagePreview = $("imagePreview");
const uploadBox = document.querySelector(".upload-box");
const uploadLabel = document.querySelector(".upload-label");
const uploadHeading = document.querySelector(".upload-box h3");
const uploadText = document.querySelector(".upload-box p");
const uploadButton = $("upload");
const editButton = $("Edit");

const editorImage = $("editorImage");
const imageContainer = document.querySelector(".image-container");
const brandHome = $("brandHome");
const saveLink = $("saveLink");
const hostLink = $("hostLink");

const hostPanel = $("hostPanel");
const generateUrlBtn = $("generateUrlBtn");
const hostStatus = $("hostStatus");
const hostResults = $("hostResults");
const publicUrlInput = $("publicUrl");
const htmlCodeInput = $("htmlCode");
const markdownCodeInput = $("markdownCode");
const copyUrlBtn = $("copyUrlBtn");
const copyHtmlBtn = $("copyHtmlBtn");
const copyMarkdownBtn = $("copyMarkdownBtn");

const toolButtons = document.querySelectorAll(".tool-btn");

const cropControls = $("cropControls");
const applyCropButton = $("applyCrop");
const cancelCropButton = $("cancelCrop");

const adjustControls = $("adjustControls");
const sliders = {
    brightness: $("brightness"),
    contrast: $("contrast"),
    saturation: $("saturation"),
    grayscale: $("grayscale"),
    blur: $("blur")
};
const resetAdjustButton = $("resetAdjust");
const applyAdjustButton = $("applyAdjust");

const bgRemoveControls = $("bgRemoveControls");
const bgStatus = $("bgStatus");
const removeBackgroundBtn = $("removeBackgroundBtn");
const applyBgRemoval = $("applyBgRemoval");
const cancelBgRemoval = $("cancelBgRemoval");

const markupControls = $("markupControls");
const brushColor = $("brushColor");
const brushSize = $("brushSize");
const brushSizeValue = $("brushSizeValue");
const markupTextInput = $("markupTextInput");
const addMarkupTextButton = $("addMarkupText");
const undoMarkupButton = $("undoMarkup");
const clearMarkupButton = $("clearMarkup");
const applyMarkupButton = $("applyMarkup");
const cancelMarkupButton = $("cancelMarkup");
const toggleEraserButton = $("toggleEraser");
const deleteMarkupTextButton = $("deleteMarkupText");

const panels = {
    crop: cropControls,
    adjust: adjustControls,
    "remove-bg": bgRemoveControls,
    markup: markupControls
};


/* ========== STATE ========== */

const state = { blob: null, url: null, name: "image" };

let activeTool = null;
let toolSession = 0;   // goes up when a tool closes, so old async work stops
let busy = false;      // true while applying or uploading
let uploadTimes = [];

let cropper = null;
let bgResultBlob = null;
let bgLib = null;

let markupCanvas = null;
let markupCtx = null;
let markupImage = null;
let markupStrokes = [];
let markupTexts = [];
let markupHistory = [];
let selectedText = -1;
let eraserMode = false;
let isDrawing = false;
let isErasing = false;
let erasedThisDrag = false;
let isMovingText = false;
let moveHistoryPushed = false;
let moveOffset = { x: 0, y: 0 };
let redrawFrame = 0;


/* ========== HELPERS ========== */

function clearHostResults() {
    if (hostResults) hostResults.hidden = true;
    if (hostStatus) hostStatus.textContent = "";
}

function hideHostPanel() {
    if (hostPanel) hostPanel.hidden = true;
}

function showHostPanel() {
    if (!hostPanel) {
        alert("The host panel is missing from the page.");
        return;
    }
    hostPanel.hidden = false;
    hostPanel.scrollIntoView({ behavior: "smooth", block: "center" });
}

function showView(name) {
    homeView.hidden = name !== "home";
    editView.hidden = name !== "edit";
}

// Sets img.src and resolves once the image has loaded
function setImageSrc(img, url) {
    if (img.getAttribute("src") === url && img.complete && img.naturalWidth > 0) {
        return Promise.resolve(img);
    }

    return new Promise(function (resolve, reject) {
        img.onload = function () {
            img.onload = img.onerror = null;
            resolve(img);
        };
        img.onerror = function () {
            img.onload = img.onerror = null;
            reject(new Error("The image couldn't be loaded."));
        };
        img.src = url;
    });
}

function loadImage(url) {
    return setImageSrc(new Image(), url);
}

function canvasToBlob(canvas) {
    return new Promise(function (resolve, reject) {
        canvas.toBlob(function (blob) {
            if (blob) resolve(blob);
            else reject(new Error("Couldn't export the image (it may be too large)."));
        }, "image/png");
    });
}

// Replaces the working image after an edit is applied
async function setCurrentImage(blob) {
    const oldUrl = state.url;
    const newUrl = URL.createObjectURL(blob);

    try {
        await setImageSrc(editorImage, newUrl);
    } catch (err) {
        URL.revokeObjectURL(newUrl);
        throw err;
    }

    state.blob = blob;
    state.url = newUrl;
    imagePreview.src = newUrl;
    clearHostResults();

    if (oldUrl) URL.revokeObjectURL(oldUrl);
}

function formatBytes(bytes) {
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + " KB";
    return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

// Shows a message and returns true if a tool is still open
function blockIfToolOpen(action) {
    if (!activeTool) return false;
    alert("Please Apply or Cancel your " + TOOL_NAMES[activeTool] + " first, then " + action + ".");
    return true;
}

// Upload times from the last 60 seconds (kept after a page refresh)
function getRecentUploads() {
    try {
        const saved = JSON.parse(localStorage.getItem("mochiboxUploads"));
        if (Array.isArray(saved)) uploadTimes = saved;
    } catch (err) { /* storage blocked: use memory only */ }

    uploadTimes = uploadTimes.filter(function (t) { return Date.now() - t < 60000; });
    return uploadTimes;
}

function recordUpload() {
    uploadTimes = getRecentUploads().concat(Date.now());
    try {
        localStorage.setItem("mochiboxUploads", JSON.stringify(uploadTimes));
    } catch (err) { /* storage blocked: use memory only */ }
}


/* ========== HOME: FILE SELECTION ========== */

function loadFile(file) {
    if (!file || busy) return;

    if (!CONFIG.ALLOWED_TYPES.includes(file.type)) {
        alert("Please choose a PNG, JPG, WebP, GIF, BMP or AVIF image.");
        return;
    }

    if (file.size > CONFIG.MAX_INPUT_BYTES) {
        alert("That file is too big. Please choose one under " + formatBytes(CONFIG.MAX_INPUT_BYTES) + ".");
        return;
    }

    if (state.url) URL.revokeObjectURL(state.url);

    state.blob = file;
    state.name = file.name || "image";
    state.url = URL.createObjectURL(file);

    imagePreview.src = state.url;
    imagePreview.style.display = "block";
    clearHostResults();

    uploadHeading.textContent = "Image selected!";
    uploadText.textContent = "Edit or upload the image to get public URLs";
}

imageInput.addEventListener("change", function () {
    loadFile(imageInput.files[0]);
    imageInput.value = "";   // lets the same file be chosen again
});

uploadLabel.addEventListener("keydown", function (e) {
    if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        imageInput.click();
    }
});

["dragenter", "dragover"].forEach(function (type) {
    uploadBox.addEventListener(type, function (e) {
        e.preventDefault();
        uploadBox.classList.add("drag-over");
    });
});

uploadBox.addEventListener("dragleave", function (e) {
    if (!uploadBox.contains(e.relatedTarget)) uploadBox.classList.remove("drag-over");
});

uploadBox.addEventListener("drop", function (e) {
    e.preventDefault();
    uploadBox.classList.remove("drag-over");
    loadFile(e.dataTransfer.files[0]);
});

// Stop the browser opening a file dropped outside the box
window.addEventListener("dragover", function (e) { e.preventDefault(); });
window.addEventListener("drop", function (e) { e.preventDefault(); });


/* ========== HOME: BUTTONS ========== */

async function openEditView() {
    if (!state.blob) {
        alert("Please select an image first!");
        return false;
    }

    closeActiveTool();
    hideHostPanel();

    try {
        await setImageSrc(editorImage, state.url);
    } catch (err) {
        alert(err.message);
        return false;
    }

    showView("edit");
    window.scrollTo(0, 0);
    return true;
}

editButton.addEventListener("click", openEditView);

uploadButton.addEventListener("click", async function () {
    if (await openEditView()) showHostPanel();
});


/* ========== EDIT: NAVBAR ========== */

brandHome.addEventListener("click", function () {
    if (busy) return;
    closeActiveTool();
    hideHostPanel();
    showView("home");
});

saveLink.addEventListener("click", function (e) {
    e.preventDefault();
    if (busy || !state.blob || blockIfToolOpen("save")) return;

    const base = state.name.replace(/\.[^.]+$/, "") || "image";
    const url = URL.createObjectURL(state.blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = base + "-mochibox." + (EXTENSIONS[state.blob.type] || "png");
    document.body.appendChild(a);
    a.click();
    a.remove();

    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
});

hostLink.addEventListener("click", function (e) {
    e.preventDefault();
    if (busy || blockIfToolOpen("click Host")) return;

    if (hostPanel && !hostPanel.hidden) hideHostPanel();
    else showHostPanel();
});


/* ========== HOSTING ========== */

// Resizes and re-encodes before upload (this also removes GPS and other photo data)
async function prepareForUpload(blob) {
    if (blob.type === "image/gif") return blob;   // keep animations

    const tempUrl = URL.createObjectURL(blob);
    let img;
    try {
        img = await loadImage(tempUrl);
    } finally {
        URL.revokeObjectURL(tempUrl);
    }

    let scale = Math.min(1, CONFIG.MAX_UPLOAD_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    let best = null;

    for (let attempt = 0; attempt < 4; attempt++) {
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);

        const quality = 0.85 - attempt * 0.1;
        const encode = function (type) {
            return new Promise(function (resolve) { canvas.toBlob(resolve, type, quality); });
        };

        let out = await encode("image/webp");
        // Some browsers can't make WebP, so use JPEG for photos there
        if (blob.type === "image/jpeg" && (!out || out.type !== "image/webp")) {
            out = await encode("image/jpeg");
        }

        if (out && (!best || out.size < best.size)) best = out;
        if (best && best.size <= CONFIG.MAX_UPLOAD_BYTES) break;
        scale *= 0.75;
    }

    if (!best) throw new Error("Couldn't prepare this image.");
    return best;
}

async function uploadImage(blob) {
    const form = new FormData();
    form.append("image", blob, "mochibox." + (EXTENSIONS[blob.type] || "png"));

    const res = await fetch(CONFIG.UPLOAD_ENDPOINT, { method: "POST", body: form });

    if (res.status === 429) throw new Error("Try again later.");

    let json = null;
    try {
        json = await res.json();
    } catch (err) { /* not JSON: handled below */ }

    if (!res.ok || !json || !json.success || !json.url) {
        throw new Error((json && json.error) || "Upload failed (status " + res.status + ").");
    }

    return json.url;
}

function setHostStatus(text) {
    if (hostStatus) hostStatus.textContent = text;
}

function expiryNote() {
    const days = CONFIG.LINK_LIFETIME_DAYS;
    if (!days) return "";
    return " Links stay online for " + days + " day" + (days === 1 ? "" : "s") + ".";
}

async function copyText(input, message) {
    if (!input || !input.value) return;

    try {
        await navigator.clipboard.writeText(input.value);
        setHostStatus(message);
    } catch (err) {
        input.select();
        setHostStatus("Couldn't copy automatically. Press Ctrl+C.");
    }
}

if (generateUrlBtn) {
    generateUrlBtn.addEventListener("click", async function () {
        if (busy) return;

        if (!state.blob) {
            setHostStatus("Please upload an image first.");
            return;
        }

        if (blockIfToolOpen("generate the link")) return;

        if (getRecentUploads().length >= CONFIG.UPLOADS_PER_MINUTE) {
            setHostStatus("Try again later.");
            return;
        }

        busy = true;
        generateUrlBtn.disabled = true;
        if (hostResults) hostResults.hidden = true;

        try {
            setHostStatus("Preparing your image...");
            const blob = await prepareForUpload(state.blob);

            if (blob.size > CONFIG.MAX_UPLOAD_BYTES) {
                throw new Error("This image is too large to host (max " +
                    formatBytes(CONFIG.MAX_UPLOAD_BYTES) + "). Try cropping it first.");
            }

            setHostStatus("Uploading (" + formatBytes(blob.size) + ")...");
            recordUpload();
            const liveUrl = await uploadImage(blob);

            if (publicUrlInput) publicUrlInput.value = liveUrl;
            if (htmlCodeInput) {
                htmlCodeInput.value = '<img src="' + liveUrl + '" alt="Image hosted with MOCHIBOX">';
            }
            if (markdownCodeInput) {
                markdownCodeInput.value = "![Image hosted with MOCHIBOX](" + liveUrl + ")";
            }

            if (hostResults) hostResults.hidden = false;
            setHostStatus("Your image is live! ✦" + expiryNote());
        } catch (err) {
            console.error("MOCHIBOX hosting error:", err);
            setHostStatus("Upload failed: " + (err.message || "unknown error"));
        } finally {
            generateUrlBtn.disabled = false;
            busy = false;
        }
    });
}

[
    [copyUrlBtn, publicUrlInput, "URL copied! ✦"],
    [copyHtmlBtn, htmlCodeInput, "HTML copied!"],
    [copyMarkdownBtn, markdownCodeInput, "Markdown copied!"]
].forEach(function (item) {
    if (item[0]) {
        item[0].addEventListener("click", function () { copyText(item[1], item[2]); });
    }
});


/* ========== TOOLBAR ========== */

function updateToolUI() {
    toolButtons.forEach(function (b) {
        b.classList.toggle("active", b.dataset.tool === activeTool);
    });
    Object.keys(panels).forEach(function (name) {
        panels[name].hidden = name !== activeTool;
    });
}

// Closes the open tool WITHOUT applying it
function closeActiveTool() {
    toolSession++;

    if (activeTool === "crop") destroyCropper();
    else if (activeTool === "adjust") resetAdjustValues();
    else if (activeTool === "remove-bg") closeBgRemoval();
    else if (activeTool === "markup") closeMarkup();

    activeTool = null;
    updateToolUI();
}

async function openTool(tool) {
    if (busy || tool === activeTool || !state.blob) return;

    closeActiveTool();
    hideHostPanel();
    activeTool = tool;
    updateToolUI();

    const session = toolSession;

    try {
        if (tool === "crop") startCrop();
        else if (tool === "adjust") resetAdjustValues();
        else if (tool === "remove-bg") startBgRemoval();
        else if (tool === "markup") await startMarkup(session);
    } catch (err) {
        alert(err.message || "Couldn't open this tool.");
        if (session === toolSession) closeActiveTool();
    }
}

toolButtons.forEach(function (btn) {
    btn.addEventListener("click", function () { openTool(btn.dataset.tool); });
});


/* ========== CROP ========== */

function startCrop() {
    if (typeof Cropper === "undefined") {
        throw new Error("The crop library didn't load. Check your connection and refresh the page.");
    }

    cropper = new Cropper(editorImage, {
        viewMode: 1,
        autoCropArea: 0.8,
        responsive: true,
        background: false,
        movable: true,
        zoomable: true,
        rotatable: false,
        scalable: false
    });
}

function destroyCropper() {
    if (cropper) {
        cropper.destroy();
        cropper = null;
    }
}

applyCropButton.addEventListener("click", async function () {
    if (!cropper || !cropper.ready || busy) return;
    busy = true;

    try {
        const canvas = cropper.getCroppedCanvas({
            imageSmoothingEnabled: true,
            imageSmoothingQuality: "high"
        });
        if (!canvas) throw new Error("Couldn't crop this image.");

        const blob = await canvasToBlob(canvas);
        destroyCropper();
        await setCurrentImage(blob);
    } catch (err) {
        alert(err.message || "Couldn't crop this image.");
    } finally {
        closeActiveTool();
        busy = false;
    }
});

cancelCropButton.addEventListener("click", function () {
    if (!busy) closeActiveTool();
});


/* ========== ADJUST ========== */

function filterSupported() {
    return "filter" in CanvasRenderingContext2D.prototype;
}

function isDefaultAdjust() {
    return Object.keys(sliders).every(function (name) {
        return sliders[name].value === sliders[name].defaultValue;
    });
}

// blurScale makes the full-size blur match the on-screen preview
function buildFilter(blurScale) {
    return "brightness(" + sliders.brightness.value + "%) " +
        "contrast(" + sliders.contrast.value + "%) " +
        "saturate(" + sliders.saturation.value + "%) " +
        "grayscale(" + sliders.grayscale.value + "%) " +
        "blur(" + (Number(sliders.blur.value) * blurScale) + "px)";
}

function updateAdjustments() {
    Object.keys(sliders).forEach(function (name) {
        $(name + "Value").textContent = sliders[name].value + (name === "blur" ? "px" : "%");
    });
    editorImage.style.filter = isDefaultAdjust() ? "none" : buildFilter(1);
}

function resetAdjustValues() {
    Object.keys(sliders).forEach(function (name) {
        sliders[name].value = sliders[name].defaultValue;
    });
    updateAdjustments();
}

function renderWithFilter() {
    const canvas = document.createElement("canvas");
    canvas.width = editorImage.naturalWidth;
    canvas.height = editorImage.naturalHeight;

    const blurScale = canvas.width / (editorImage.clientWidth || canvas.width);
    const ctx = canvas.getContext("2d");
    ctx.filter = buildFilter(blurScale);
    ctx.drawImage(editorImage, 0, 0, canvas.width, canvas.height);

    return canvas;
}

Object.keys(sliders).forEach(function (name) {
    sliders[name].addEventListener("input", updateAdjustments);
});

resetAdjustButton.addEventListener("click", resetAdjustValues);

applyAdjustButton.addEventListener("click", async function () {
    if (busy || activeTool !== "adjust") return;

    if (isDefaultAdjust()) {
        closeActiveTool();
        return;
    }

    if (!filterSupported()) {
        alert("This browser can't apply adjustments. Please try Chrome, Edge or Firefox.");
        return;
    }

    busy = true;

    try {
        const blob = await canvasToBlob(renderWithFilter());
        await setCurrentImage(blob);
        closeActiveTool();   // also removes the CSS preview filter
    } catch (err) {
        alert(err.message || "Couldn't apply the adjustments.");
    } finally {
        busy = false;
    }
});


/* ========== BACKGROUND REMOVAL ========== */

function startBgRemoval() {
    bgResultBlob = null;
    bgStatus.textContent = "Ready to remove the background.";
    removeBackgroundBtn.hidden = false;
    removeBackgroundBtn.disabled = false;
    applyBgRemoval.hidden = true;
}

function closeBgRemoval() {
    bgResultBlob = null;

    const shown = editorImage.getAttribute("src");
    if (state.url && shown !== state.url) {
        editorImage.src = state.url;
        if (shown && shown.startsWith("blob:")) URL.revokeObjectURL(shown);
    }
}

removeBackgroundBtn.addEventListener("click", async function () {
    if (activeTool !== "remove-bg") return;

    const session = toolSession;
    removeBackgroundBtn.disabled = true;
    bgStatus.textContent = "Loading AI model... This may take a while.";

    try {
        if (!bgLib) {
            bgLib = await import("https://esm.sh/@imgly/background-removal@1.7.0");
        }
        if (session !== toolSession) return;

        bgStatus.textContent = "Processing your image...";
        const result = await bgLib.removeBackground(state.blob, {
            output: { format: "image/png" }
        });
        if (session !== toolSession) return;

        const previewUrl = URL.createObjectURL(result);
        try {
            await setImageSrc(editorImage, previewUrl);
        } catch (err) {
            URL.revokeObjectURL(previewUrl);
            throw err;
        }
        if (session !== toolSession) return;

        bgResultBlob = result;
        bgStatus.textContent = "Background removed! Check the result.";
        removeBackgroundBtn.hidden = true;
        applyBgRemoval.hidden = false;
    } catch (error) {
        console.error("Background removal error:", error);
        if (session !== toolSession) return;
        bgStatus.textContent = "Something went wrong. Check your internet connection and try again.";
        removeBackgroundBtn.disabled = false;
    }
});

applyBgRemoval.addEventListener("click", async function () {
    if (!bgResultBlob || busy) return;
    busy = true;

    try {
        const previewUrl = editorImage.getAttribute("src");
        await setCurrentImage(bgResultBlob);
        if (previewUrl !== state.url) URL.revokeObjectURL(previewUrl);
        closeActiveTool();
    } catch (err) {
        alert(err.message || "Couldn't apply the result.");
    } finally {
        busy = false;
    }
});

cancelBgRemoval.addEventListener("click", function () {
    if (!busy) closeActiveTool();
});


/* ========== MARKUP ========== */

async function startMarkup(session) {
    const img = await loadImage(state.url);
    if (session !== toolSession) return;

    markupImage = img;
    markupCanvas = document.createElement("canvas");
    markupCanvas.id = "markupCanvas";
    markupCanvas.width = img.naturalWidth;
    markupCanvas.height = img.naturalHeight;
    markupCtx = markupCanvas.getContext("2d");

    markupCanvas.addEventListener("pointerdown", onMarkupPointerDown);
    markupCanvas.addEventListener("pointermove", onMarkupPointerMove);
    markupCanvas.addEventListener("pointerup", endMarkupPointer);
    markupCanvas.addEventListener("pointercancel", endMarkupPointer);

    imageContainer.appendChild(markupCanvas);
    editorImage.style.display = "none";
    markupCanvas.style.display = "block";

    markupStrokes = [];
    markupTexts = [];
    markupHistory = [];
    selectedText = -1;
    setEraser(false);
    drawMarkup();
}

function closeMarkup() {
    if (redrawFrame) {
        cancelAnimationFrame(redrawFrame);
        redrawFrame = 0;
    }
    if (markupCanvas) markupCanvas.remove();

    markupCanvas = markupCtx = markupImage = null;
    markupStrokes = [];
    markupTexts = [];
    markupHistory = [];
    selectedText = -1;
    isDrawing = isErasing = isMovingText = false;
    setEraser(false);
    markupTextInput.value = "";
    editorImage.style.display = "";
}

// Canvas pixels per screen pixel
function getScale() {
    const rect = markupCanvas.getBoundingClientRect();
    return rect.width ? markupCanvas.width / rect.width : 1;
}

function getMarkupPosition(e) {
    const rect = markupCanvas.getBoundingClientRect();
    return {
        x: (e.clientX - rect.left) * (markupCanvas.width / rect.width),
        y: (e.clientY - rect.top) * (markupCanvas.height / rect.height)
    };
}

function scheduleRedraw() {
    if (redrawFrame) return;
    redrawFrame = requestAnimationFrame(function () {
        redrawFrame = 0;
        drawMarkup();
    });
}

function drawMarkup() {
    if (!markupCanvas) return;
    const ctx = markupCtx;

    ctx.clearRect(0, 0, markupCanvas.width, markupCanvas.height);
    ctx.drawImage(markupImage, 0, 0, markupCanvas.width, markupCanvas.height);

    markupStrokes.forEach(function (stroke) {
        const pts = stroke.points;

        ctx.beginPath();
        if (pts.length === 1) {   // a single click makes a dot
            ctx.arc(pts[0].x, pts[0].y, stroke.size / 2, 0, Math.PI * 2);
            ctx.fillStyle = stroke.color;
            ctx.fill();
            return;
        }

        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.strokeStyle = stroke.color;
        ctx.lineWidth = stroke.size;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.stroke();
    });

    markupTexts.forEach(function (t, index) {
        ctx.font = "bold " + t.fontSize + "px Arial";
        ctx.fillStyle = t.color;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(t.text, t.x, t.y);

        if (index === selectedText) {
            const width = ctx.measureText(t.text).width;
            const pad = t.fontSize * 0.25;

            ctx.strokeStyle = "#71836D";
            ctx.lineWidth = Math.max(2, t.fontSize / 20);
            ctx.setLineDash([t.fontSize / 4, t.fontSize / 6]);
            ctx.strokeRect(t.x - width / 2 - pad, t.y - t.fontSize / 2 - pad,
                width + pad * 2, t.fontSize + pad * 2);
            ctx.setLineDash([]);
        }
    });
}

function pushHistory() {
    markupHistory.push({
        strokes: markupStrokes.slice(),
        texts: markupTexts.map(function (t) { return Object.assign({}, t); })
    });
    if (markupHistory.length > 50) markupHistory.shift();
}

function undoMarkup() {
    if (!markupCanvas || markupHistory.length === 0) return;

    const snapshot = markupHistory.pop();
    markupStrokes = snapshot.strokes;
    markupTexts = snapshot.texts;
    selectedText = -1;
    drawMarkup();
}

function findTextAt(pos) {
    for (let i = markupTexts.length - 1; i >= 0; i--) {
        const t = markupTexts[i];
        markupCtx.font = "bold " + t.fontSize + "px Arial";
        const halfW = markupCtx.measureText(t.text).width / 2 + t.fontSize * 0.25;
        const halfH = t.fontSize * 0.75;

        if (Math.abs(pos.x - t.x) <= halfW && Math.abs(pos.y - t.y) <= halfH) return i;
    }
    return -1;
}

function distanceToSegment(p, a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSq = dx * dx + dy * dy;

    let t = lengthSq === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq;
    t = Math.max(0, Math.min(1, t));

    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

// Removes one stroke near pos
function eraseAt(pos) {
    const scale = getScale();

    for (let i = markupStrokes.length - 1; i >= 0; i--) {
        const stroke = markupStrokes[i];
        const pts = stroke.points;
        const reach = stroke.size / 2 + 8 * scale;

        const hit = pts.some(function (point, j) {
            return distanceToSegment(pos, pts[j - 1] || point, point) <= reach;
        });

        if (hit) {
            if (!erasedThisDrag) {   // one undo step per drag
                pushHistory();
                erasedThisDrag = true;
            }
            markupStrokes.splice(i, 1);
            return true;
        }
    }
    return false;
}

function onMarkupPointerDown(e) {
    // isPrimary ignores a second finger
    if (busy || !e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;

    e.preventDefault();
    markupCanvas.setPointerCapture(e.pointerId);
    const pos = getMarkupPosition(e);

    if (eraserMode) {
        selectedText = -1;
        isErasing = true;
        erasedThisDrag = false;
        eraseAt(pos);
        scheduleRedraw();
        return;
    }

    const textIndex = findTextAt(pos);

    if (textIndex !== -1) {
        selectedText = textIndex;
        moveOffset.x = pos.x - markupTexts[textIndex].x;
        moveOffset.y = pos.y - markupTexts[textIndex].y;
        isMovingText = true;
        moveHistoryPushed = false;
        scheduleRedraw();
        return;
    }

    selectedText = -1;
    pushHistory();
    isDrawing = true;
    markupStrokes.push({
        points: [pos],
        color: brushColor.value,
        size: Number(brushSize.value) * getScale()
    });
    scheduleRedraw();
}

function onMarkupPointerMove(e) {
    if (!e.isPrimary || (!isDrawing && !isErasing && !isMovingText)) return;

    const pos = getMarkupPosition(e);

    if (isErasing) {
        if (eraseAt(pos)) scheduleRedraw();
    } else if (isMovingText && selectedText !== -1) {
        if (!moveHistoryPushed) {
            pushHistory();
            moveHistoryPushed = true;
        }
        markupTexts[selectedText].x = pos.x - moveOffset.x;
        markupTexts[selectedText].y = pos.y - moveOffset.y;
        scheduleRedraw();
    } else if (isDrawing && markupStrokes.length) {
        markupStrokes[markupStrokes.length - 1].points.push(pos);
        scheduleRedraw();
    }
}

function endMarkupPointer(e) {
    if (e.isPrimary) isDrawing = isErasing = isMovingText = false;
}

function setEraser(on) {
    eraserMode = on;
    toggleEraserButton.classList.toggle("active", on);
    if (markupCanvas) markupCanvas.style.cursor = on ? "cell" : "crosshair";
}

toggleEraserButton.addEventListener("click", function () {
    if (!markupCanvas) return;
    setEraser(!eraserMode);
    selectedText = -1;
    drawMarkup();
});

brushSize.addEventListener("input", function () {
    brushSizeValue.textContent = brushSize.value + "px";
});

function addMarkupText() {
    if (!markupCanvas || busy) return;

    const text = markupTextInput.value.trim();
    if (!text) {
        alert("Type some text first!");
        return;
    }

    pushHistory();
    setEraser(false);
    markupTexts.push({
        text: text,
        x: markupCanvas.width / 2,
        y: markupCanvas.height / 2,
        color: brushColor.value,
        fontSize: Math.round(40 * getScale())
    });
    selectedText = markupTexts.length - 1;
    markupTextInput.value = "";
    drawMarkup();
}

addMarkupTextButton.addEventListener("click", addMarkupText);

markupTextInput.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        addMarkupText();
    }
});

function deleteSelectedText() {
    if (!markupCanvas || busy || selectedText === -1) return false;

    pushHistory();
    markupTexts.splice(selectedText, 1);
    selectedText = -1;
    drawMarkup();
    return true;
}

deleteMarkupTextButton.addEventListener("click", function () {
    if (markupCanvas && !deleteSelectedText()) {
        alert("Click a text on the image to select it first!");
    }
});

document.addEventListener("keydown", function (e) {
    if (e.key !== "Delete" && e.key !== "Backspace") return;
    if (!markupCanvas || selectedText === -1) return;

    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;

    e.preventDefault();
    deleteSelectedText();
});

undoMarkupButton.addEventListener("click", function () {
    if (!busy) undoMarkup();
});

clearMarkupButton.addEventListener("click", function () {
    if (!markupCanvas || busy) return;
    if (markupStrokes.length === 0 && markupTexts.length === 0) return;

    pushHistory();
    markupStrokes = [];
    markupTexts = [];
    selectedText = -1;
    drawMarkup();
});

applyMarkupButton.addEventListener("click", async function () {
    if (!markupCanvas || busy) return;

    if (markupStrokes.length === 0 && markupTexts.length === 0) {
        closeActiveTool();
        return;
    }

    busy = true;

    try {
        selectedText = -1;   // hide the selection box before exporting
        drawMarkup();
        const blob = await canvasToBlob(markupCanvas);
        await setCurrentImage(blob);
        closeActiveTool();
    } catch (err) {
        alert(err.message || "Couldn't apply the markup.");
    } finally {
        busy = false;
    }
});

cancelMarkupButton.addEventListener("click", function () {
    if (!busy) closeActiveTool();
});
