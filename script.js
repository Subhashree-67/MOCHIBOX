"use strict";

/* =====================================================
   MOCHIBOX - script.js
   Home view + Edit view (crop, adjust, bg removal, markup)
   + Supabase hosting (Generate URL / HTML / Markdown)
   ===================================================== */

/* ==========================
   SUPABASE
   ========================== */

const SUPABASE_URL = "https://dlqgogfzdkzvndjrdrnj.supabase.co";
const SUPABASE_KEY = "sb_publishable_y9vpLlopJv1VIvpmzoXEEg_Z_amJJji";
const BUCKET = "mochibox-assets";   // must be a PUBLIC bucket with an insert policy for anon

// Named supabaseClient so it can't clash with the library's window.supabase
const supabaseClient = (window.supabase && window.supabase.createClient)
    ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY)
    : null;

if (!supabaseClient) {
    console.error("Supabase library didn't load. Add its <script> tag before script.js.");
}


/* ==========================
   ELEMENTS
   ========================== */

const homeView = document.getElementById("homeView");
const editView = document.getElementById("editView");

const imageInput = document.getElementById("imageInput");
const imagePreview = document.getElementById("imagePreview");
const editorImage = document.getElementById("editorImage");
const imageContainer = document.querySelector(".image-container");

const uploadBox = document.querySelector(".upload-box");
const uploadHeading = document.querySelector(".upload-box h3");
const uploadText = document.querySelector(".upload-box p");

const uploadButton = document.getElementById("upload");
const editButton = document.getElementById("Edit");

const brandHome = document.getElementById("brandHome");
const saveLink = document.getElementById("saveLink");
const hostLink = document.getElementById("hostLink");

// Host panel (every one of these may be missing from the HTML; the code handles that)
const hostPanel = document.getElementById("hostPanel");
const generateUrlBtn = document.getElementById("generateUrlBtn");
const hostStatus = document.getElementById("hostStatus");
const hostResults = document.getElementById("hostResults");
const publicUrlInput = document.getElementById("publicUrl");
const htmlCodeInput = document.getElementById("htmlCode");
const markdownCodeInput = document.getElementById("markdownCode");
const copyUrlBtn = document.getElementById("copyUrlBtn");
const copyHtmlBtn = document.getElementById("copyHtmlBtn");
const copyMarkdownBtn = document.getElementById("copyMarkdownBtn");

const toolButtons = document.querySelectorAll(".tool-btn");

// Crop
const cropControls = document.getElementById("cropControls");
const applyCropButton = document.getElementById("applyCrop");
const cancelCropButton = document.getElementById("cancelCrop");

// Adjust
const adjustControls = document.getElementById("adjustControls");
const brightnessSlider = document.getElementById("brightness");
const contrastSlider = document.getElementById("contrast");
const saturationSlider = document.getElementById("saturation");
const grayscaleSlider = document.getElementById("grayscale");
const blurSlider = document.getElementById("blur");
const brightnessValue = document.getElementById("brightnessValue");
const contrastValue = document.getElementById("contrastValue");
const saturationValue = document.getElementById("saturationValue");
const grayscaleValue = document.getElementById("grayscaleValue");
const blurValue = document.getElementById("blurValue");
const resetAdjustButton = document.getElementById("resetAdjust");
const applyAdjustButton = document.getElementById("applyAdjust");

// Background removal
const bgRemoveControls = document.getElementById("bgRemoveControls");
const bgStatus = document.getElementById("bgStatus");
const removeBackgroundBtn = document.getElementById("removeBackgroundBtn");
const applyBgRemoval = document.getElementById("applyBgRemoval");
const cancelBgRemoval = document.getElementById("cancelBgRemoval");

// Markup
const markupControls = document.getElementById("markupControls");
const brushColor = document.getElementById("brushColor");
const brushSize = document.getElementById("brushSize");
const brushSizeValue = document.getElementById("brushSizeValue");
const markupTextInput = document.getElementById("markupTextInput");
const addMarkupTextButton = document.getElementById("addMarkupText");
const undoMarkupButton = document.getElementById("undoMarkup");
const clearMarkupButton = document.getElementById("clearMarkup");
const applyMarkupButton = document.getElementById("applyMarkup");
const cancelMarkupButton = document.getElementById("cancelMarkup");
const toggleEraserButton = document.getElementById("toggleEraser");
const deleteMarkupTextButton = document.getElementById("deleteMarkupText");

const panels = {
    crop: cropControls,
    adjust: adjustControls,
    "remove-bg": bgRemoveControls,
    markup: markupControls
};

const EXTENSIONS = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/bmp": "bmp",
    "image/avif": "avif",
    "image/svg+xml": "svg"
};


/* ==========================
   STATE
   ========================== */

// The Blob is the source of truth; the URL is just a handle used to display it.
const state = {
    blob: null,
    url: null,
    name: "image"
};

let activeTool = null;   // "crop" | "adjust" | "remove-bg" | "markup" | null
let toolSession = 0;     // changes every time a tool closes (cancels stale async work)
let busy = false;        // true while an apply/save/upload is running

let cropper = null;

// Background removal state
let bgResultBlob = null;
let bgLib = null;

// Markup state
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


/* ==========================
   HELPERS
   ========================== */

function showView(name) {
    homeView.hidden = name !== "home";
    editView.hidden = name !== "edit";
}

// Sets img.src and resolves when it has loaded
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

// Replace the working image with a new Blob (after an edit is applied)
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

    if (oldUrl) URL.revokeObjectURL(oldUrl);
}

// crypto.randomUUID only exists on HTTPS / localhost, so keep a fallback
function makeId() {
    if (window.crypto && typeof crypto.randomUUID === "function") {
        return crypto.randomUUID();
    }
    return Date.now() + "-" + Math.random().toString(36).slice(2, 10);
}


/* ==========================
   HOME: FILE SELECTION
   ========================== */

function loadFile(file) {
    if (!file) return;

    if (!file.type.startsWith("image/")) {
        alert("Please select a valid image file!");
        return;
    }

    if (state.url) URL.revokeObjectURL(state.url);

    state.blob = file;
    state.name = file.name || "image";
    state.url = URL.createObjectURL(file);

    imagePreview.src = state.url;
    imagePreview.style.display = "block";

    uploadHeading.textContent = "Image selected!";
    uploadText.textContent = "Edit or upload the image to get public URLs";
}

imageInput.addEventListener("change", function () {
    loadFile(imageInput.files[0]);
    // Reset so choosing the same file again still triggers "change"
    imageInput.value = "";
});

// Drag & drop
uploadBox.addEventListener("dragenter", function (e) {
    e.preventDefault();
    uploadBox.classList.add("drag-over");
});

uploadBox.addEventListener("dragover", function (e) {
    e.preventDefault();
    uploadBox.classList.add("drag-over");
});

uploadBox.addEventListener("dragleave", function (e) {
    if (!uploadBox.contains(e.relatedTarget)) {
        uploadBox.classList.remove("drag-over");
    }
});

uploadBox.addEventListener("drop", function (e) {
    e.preventDefault();
    uploadBox.classList.remove("drag-over");
    loadFile(e.dataTransfer.files[0]);
});

// Stop the browser from opening a dropped file when missing the box
window.addEventListener("dragover", function (e) { e.preventDefault(); });
window.addEventListener("drop", function (e) { e.preventDefault(); });


/* ==========================
   HOME: BUTTONS
   ========================== */

// Opens the edit view with the current image
async function openEditView() {
    closeActiveTool();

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

editButton.addEventListener("click", async function () {
    if (!state.blob) {
        alert("Please select an image first!");
        return;
    }

    await openEditView();
});

// Upload takes you to the edit view with the host panel open, ready to generate a URL
uploadButton.addEventListener("click", async function () {
    if (!state.blob) {
        alert("Please select an image first!");
        return;
    }

    const opened = await openEditView();
    if (!opened) return;

    if (hostPanel) {
        hostPanel.hidden = false;
        hostPanel.scrollIntoView({ behavior: "smooth", block: "center" });
    } else {
        alert("The host panel is missing from the page.");
    }
});


/* ==========================
   EDIT: NAVBAR
   ========================== */

brandHome.addEventListener("click", function () {
    if (busy) return;
    closeActiveTool();
    showView("home");
});

saveLink.addEventListener("click", async function (e) {
    e.preventDefault();

    if (busy || !state.blob) return;
    busy = true;

    try {
        const blob = await getExportBlob();
        const base = state.name.replace(/\.[^.]+$/, "") || "image";
        const ext = EXTENSIONS[blob.type] || "png";

        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = base + "-mochibox." + ext;
        document.body.appendChild(a);
        a.click();
        a.remove();

        setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    } catch (err) {
        alert(err.message || "Couldn't save the image.");
    } finally {
        busy = false;
    }
});

hostLink.addEventListener("click", function (e) {
    e.preventDefault();

    if (!hostPanel) {
        alert("The host panel is missing from the page.");
        return;
    }

    hostPanel.hidden = !hostPanel.hidden;

    if (!hostPanel.hidden) {
        hostPanel.scrollIntoView({ behavior: "smooth", block: "center" });
    }
});

// What Save/Host should use: the image, including any unapplied preview
async function getExportBlob() {
    if (activeTool === "markup" && markupCanvas &&
        (markupStrokes.length > 0 || markupTexts.length > 0)) {
        selectedText = -1;
        drawMarkup();
        return canvasToBlob(markupCanvas);
    }

    if (activeTool === "adjust" && !isDefaultAdjust() && filterSupported()) {
        return canvasToBlob(renderWithFilter());
    }

    if (activeTool === "remove-bg" && bgResultBlob) {
        return bgResultBlob;
    }

    return state.blob;
}


/* ==========================
   HOSTING (SUPABASE)
   ========================== */

function setHostStatus(text) {
    if (hostStatus) hostStatus.textContent = text;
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

        busy = true;
        generateUrlBtn.disabled = true;
        if (hostResults) hostResults.hidden = true;
        setHostStatus("Uploading your image...");

        try {
            if (!supabaseClient) {
                throw new Error("Supabase didn't load. Refresh the page and try again.");
            }

            // The final edited image (including any unapplied preview)
            const blob = await getExportBlob();
            if (!blob) throw new Error("Could not export your image.");

            const ext = EXTENSIONS[blob.type] || "png";
            const filePath = "uploads/" + makeId() + "." + ext;

            const { data, error } = await supabaseClient.storage
                .from(BUCKET)
                .upload(filePath, blob, {
                    contentType: blob.type || "image/png",
                    cacheControl: "3600",
                    upsert: false
                });

            if (error) throw error;

            const { data: urlData } = supabaseClient.storage
                .from(BUCKET)
                .getPublicUrl(data.path);

            const liveUrl = urlData.publicUrl;

            if (publicUrlInput) publicUrlInput.value = liveUrl;
            if (htmlCodeInput) {
                htmlCodeInput.value = '<img src="' + liveUrl + '" alt="Image hosted with MOCHIBOX">';
            }
            if (markdownCodeInput) {
                markdownCodeInput.value = "![Image hosted with MOCHIBOX](" + liveUrl + ")";
            }

            if (hostResults) hostResults.hidden = false;
            setHostStatus("Your image is live! ✦");
        } catch (err) {
            console.error("MOCHIBOX hosting error:", err);
            setHostStatus("Upload failed: " + (err.message || "unknown error"));
        } finally {
            generateUrlBtn.disabled = false;
            busy = false;
        }
    });
}

if (copyUrlBtn) {
    copyUrlBtn.addEventListener("click", function () {
        copyText(publicUrlInput, "URL copied! ✦");
    });
}

if (copyHtmlBtn) {
    copyHtmlBtn.addEventListener("click", function () {
        copyText(htmlCodeInput, "HTML copied!");
    });
}

if (copyMarkdownBtn) {
    copyMarkdownBtn.addEventListener("click", function () {
        copyText(markdownCodeInput, "Markdown copied!");
    });
}


/* ==========================
   TOOLBAR
   ========================== */

function updateToolUI() {
    toolButtons.forEach(function (b) {
        b.classList.toggle("active", b.dataset.tool === activeTool);
    });

    Object.keys(panels).forEach(function (name) {
        panels[name].hidden = name !== activeTool;
    });
}

// Closes whatever tool is open WITHOUT applying it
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
    btn.addEventListener("click", function () {
        openTool(btn.dataset.tool);
    });
});


/* ==========================
   CROP TOOL
   ========================== */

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
    if (!cropper || busy) return;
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
        closeActiveTool();
    } catch (err) {
        alert(err.message || "Couldn't crop this image.");
        closeActiveTool();
    } finally {
        busy = false;
    }
});

cancelCropButton.addEventListener("click", closeActiveTool);


/* ==========================
   ADJUST TOOL
   ========================== */

function filterSupported() {
    return "filter" in CanvasRenderingContext2D.prototype;
}

function isDefaultAdjust() {
    return brightnessSlider.value === "100" &&
        contrastSlider.value === "100" &&
        saturationSlider.value === "100" &&
        grayscaleSlider.value === "0" &&
        Number(blurSlider.value) === 0;
}

// blurScale lets the blur on a full-size image match what the preview shows
function buildFilter(blurScale) {
    return "brightness(" + brightnessSlider.value + "%) " +
        "contrast(" + contrastSlider.value + "%) " +
        "saturate(" + saturationSlider.value + "%) " +
        "grayscale(" + grayscaleSlider.value + "%) " +
        "blur(" + (Number(blurSlider.value) * blurScale) + "px)";
}

function updateAdjustments() {
    brightnessValue.textContent = brightnessSlider.value + "%";
    contrastValue.textContent = contrastSlider.value + "%";
    saturationValue.textContent = saturationSlider.value + "%";
    grayscaleValue.textContent = grayscaleSlider.value + "%";
    blurValue.textContent = blurSlider.value + "px";

    editorImage.style.filter = isDefaultAdjust() ? "none" : buildFilter(1);
}

function resetAdjustValues() {
    brightnessSlider.value = 100;
    contrastSlider.value = 100;
    saturationSlider.value = 100;
    grayscaleSlider.value = 0;
    blurSlider.value = 0;
    updateAdjustments();
}

function renderWithFilter() {
    const canvas = document.createElement("canvas");
    canvas.width = editorImage.naturalWidth;
    canvas.height = editorImage.naturalHeight;

    const shownWidth = editorImage.clientWidth || canvas.width;
    const blurScale = canvas.width / shownWidth;

    const ctx = canvas.getContext("2d");
    ctx.filter = buildFilter(blurScale);
    ctx.drawImage(editorImage, 0, 0, canvas.width, canvas.height);

    return canvas;
}

[brightnessSlider, contrastSlider, saturationSlider, grayscaleSlider, blurSlider]
    .forEach(function (slider) {
        slider.addEventListener("input", updateAdjustments);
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
        resetAdjustValues();   // clear the CSS preview filter so it isn't applied twice
        await setCurrentImage(blob);
        closeActiveTool();
    } catch (err) {
        alert(err.message || "Couldn't apply the adjustments.");
    } finally {
        busy = false;
    }
});


/* ==========================
   BACKGROUND REMOVAL TOOL
   ========================== */

function startBgRemoval() {
    bgResultBlob = null;
    bgStatus.textContent = "Ready to remove the background.";
    removeBackgroundBtn.hidden = false;
    removeBackgroundBtn.disabled = false;
    applyBgRemoval.hidden = true;
}

// Discards any unapplied preview and restores the real image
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
        if (session !== toolSession) return;   // user switched tools meanwhile

        const previewUrl = URL.createObjectURL(result);

        try {
            await setImageSrc(editorImage, previewUrl);
        } catch (err) {
            URL.revokeObjectURL(previewUrl);
            throw err;
        }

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
        const blob = bgResultBlob;
        const previewUrl = editorImage.getAttribute("src");

        await setCurrentImage(blob);   // updates state.blob + state.url
        bgResultBlob = null;

        if (previewUrl && previewUrl !== state.url && previewUrl.startsWith("blob:")) {
            URL.revokeObjectURL(previewUrl);
        }

        closeActiveTool();
    } catch (err) {
        alert(err.message || "Couldn't apply the result.");
    } finally {
        busy = false;
    }
});

cancelBgRemoval.addEventListener("click", closeActiveTool);


/* ==========================
   MARKUP TOOL
   ========================== */

async function startMarkup(session) {
    const img = await loadImage(state.url);

    // The user switched tools while the image was loading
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

    if (markupCanvas) {
        markupCanvas.remove();
        markupCanvas = null;
        markupCtx = null;
    }

    markupImage = null;
    markupStrokes = [];
    markupTexts = [];
    markupHistory = [];
    selectedText = -1;
    isDrawing = isErasing = isMovingText = false;
    setEraser(false);

    editorImage.style.display = "";
}

// How many canvas pixels one screen pixel is (so brushes/text look the same on any image size)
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
    if (!markupCanvas || !markupCtx) return;

    const ctx = markupCtx;

    ctx.clearRect(0, 0, markupCanvas.width, markupCanvas.height);
    ctx.drawImage(markupImage, 0, 0, markupCanvas.width, markupCanvas.height);

    // Strokes
    markupStrokes.forEach(function (stroke) {
        const pts = stroke.points;
        if (pts.length === 0) return;

        if (pts.length === 1) {
            ctx.beginPath();
            ctx.arc(pts[0].x, pts[0].y, stroke.size / 2, 0, Math.PI * 2);
            ctx.fillStyle = stroke.color;
            ctx.fill();
            return;
        }

        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) {
            ctx.lineTo(pts[i].x, pts[i].y);
        }
        ctx.strokeStyle = stroke.color;
        ctx.lineWidth = stroke.size;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.stroke();
    });

    // Text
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
            ctx.strokeRect(
                t.x - width / 2 - pad,
                t.y - t.fontSize / 2 - pad,
                width + pad * 2,
                t.fontSize + pad * 2
            );
            ctx.setLineDash([]);
        }
    });
}

/* ---- history (undo) ---- */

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

/* ---- hit testing ---- */

function findTextAt(pos) {
    for (let i = markupTexts.length - 1; i >= 0; i--) {
        const t = markupTexts[i];

        markupCtx.font = "bold " + t.fontSize + "px Arial";
        const width = markupCtx.measureText(t.text).width;
        const pad = t.fontSize * 0.25;

        if (pos.x >= t.x - width / 2 - pad && pos.x <= t.x + width / 2 + pad &&
            pos.y >= t.y - t.fontSize / 2 - pad && pos.y <= t.y + t.fontSize / 2 + pad) {
            return i;
        }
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

// Removes one stroke near pos. Returns true if something was erased.
function eraseAt(pos) {
    const scale = getScale();

    for (let i = markupStrokes.length - 1; i >= 0; i--) {
        const stroke = markupStrokes[i];
        const pts = stroke.points;
        const reach = stroke.size / 2 + 8 * scale;
        let hit = false;

        if (pts.length === 1) {
            hit = Math.hypot(pos.x - pts[0].x, pos.y - pts[0].y) <= reach;
        } else {
            for (let j = 1; j < pts.length; j++) {
                if (distanceToSegment(pos, pts[j - 1], pts[j]) <= reach) {
                    hit = true;
                    break;
                }
            }
        }

        if (hit) {
            if (!erasedThisDrag) {
                pushHistory();
                erasedThisDrag = true;
            }
            markupStrokes.splice(i, 1);
            return true;
        }
    }
    return false;
}

/* ---- pointer events ---- */

function onMarkupPointerDown(e) {
    if (e.pointerType === "mouse" && e.button !== 0) return;

    e.preventDefault();
    markupCanvas.setPointerCapture(e.pointerId);

    const pos = getMarkupPosition(e);

    // Eraser
    if (eraserMode) {
        selectedText = -1;
        isErasing = true;
        erasedThisDrag = false;
        eraseAt(pos);
        scheduleRedraw();
        return;
    }

    // Select / move text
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

    // Draw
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
    if (!isDrawing && !isErasing && !isMovingText) return;

    const pos = getMarkupPosition(e);

    if (isErasing) {
        if (eraseAt(pos)) scheduleRedraw();
        return;
    }

    if (isMovingText && selectedText !== -1) {
        if (!moveHistoryPushed) {
            pushHistory();
            moveHistoryPushed = true;
        }
        markupTexts[selectedText].x = pos.x - moveOffset.x;
        markupTexts[selectedText].y = pos.y - moveOffset.y;
        scheduleRedraw();
        return;
    }

    if (isDrawing) {
        const stroke = markupStrokes[markupStrokes.length - 1];
        if (stroke) {
            stroke.points.push(pos);
            scheduleRedraw();
        }
    }
}

function endMarkupPointer() {
    isDrawing = false;
    isErasing = false;
    isMovingText = false;
}

/* ---- controls ---- */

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
    if (!markupCanvas) return;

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
    if (e.key === "Enter") {
        e.preventDefault();
        addMarkupText();
    }
});

function deleteSelectedText() {
    if (!markupCanvas || selectedText === -1) return false;

    pushHistory();
    markupTexts.splice(selectedText, 1);
    selectedText = -1;
    drawMarkup();
    return true;
}

deleteMarkupTextButton.addEventListener("click", function () {
    if (!markupCanvas) return;

    if (!deleteSelectedText()) {
        alert("Click a text on the image to select it first!");
    }
});

// Delete / Backspace removes the selected text
document.addEventListener("keydown", function (e) {
    if (e.key !== "Delete" && e.key !== "Backspace") return;
    if (!markupCanvas || selectedText === -1) return;

    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;

    e.preventDefault();
    deleteSelectedText();
});

undoMarkupButton.addEventListener("click", undoMarkup);

clearMarkupButton.addEventListener("click", function () {
    if (!markupCanvas) return;
    if (markupStrokes.length === 0 && markupTexts.length === 0) return;

    pushHistory();
    markupStrokes = [];
    markupTexts = [];
    selectedText = -1;
    drawMarkup();
});

applyMarkupButton.addEventListener("click", async function () {
    if (!markupCanvas || busy) return;

    // Nothing drawn: just close the tool and keep the original image untouched
    if (markupStrokes.length === 0 && markupTexts.length === 0) {
        closeActiveTool();
        return;
    }

    busy = true;

    try {
        selectedText = -1;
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

cancelMarkupButton.addEventListener("click", closeActiveTool);