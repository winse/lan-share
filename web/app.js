const state = {
  files: [],
  view: "grid",
  query: "",
  screenshot: {
    stream: null,
    sourceCanvas: null,
    selection: null,
    start: null,
    dragging: false,
  },
};

const elements = {
  dropZone: document.querySelector("#drop-zone"),
  dropOverlay: document.querySelector("#drop-overlay"),
  fileInput: document.querySelector("#file-input"),
  selectFiles: document.querySelector("#select-files"),
  screenshotButton: document.querySelector("#screenshot-button"),
  searchInput: document.querySelector("#search-input"),
  viewButtons: [...document.querySelectorAll(".view-button")],
  fileCount: document.querySelector("#file-count"),
  libraryCaption: document.querySelector("#library-caption"),
  fileGrid: document.querySelector("#file-grid"),
  emptyState: document.querySelector("#empty-state"),
  emptyTitle: document.querySelector("#empty-title"),
  emptyDescription: document.querySelector("#empty-description"),
  uploadStatus: document.querySelector("#upload-status"),
  uploadStatusText: document.querySelector("#upload-status-text"),
  toastStack: document.querySelector("#toast-stack"),
  screenshotModal: document.querySelector("#screenshot-modal"),
  screenVideo: document.querySelector("#screen-video"),
  screenCanvas: document.querySelector("#screen-canvas"),
  screenshotClose: document.querySelector("#screenshot-close"),
  screenshotToolbar: document.querySelector("#screenshot-toolbar"),
  selectionSize: document.querySelector("#selection-size"),
  copyScreenshot: document.querySelector("#copy-screenshot"),
  uploadScreenshot: document.querySelector("#upload-screenshot"),
};

const iconPaths = {
  file: '<path d="M7 3h6l4 4v10H7V3Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M13 3v4h4M9.5 11h5M9.5 14h3.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
  image: '<rect x="4" y="4" width="12" height="12" rx="2" stroke="currentColor" stroke-width="1.7"/><circle cx="8.5" cy="8.5" r="1.3" fill="currentColor"/><path d="m5.5 14 3.1-3 2.2 2 1.5-1.4 2.2 2.4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
  archive: '<path d="M5 6h10v10H5V6Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M4 4h12v2H4V4Zm4 6h4m-4 3h4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
  video: '<rect x="3.5" y="5.5" width="10" height="9" rx="2" stroke="currentColor" stroke-width="1.7"/><path d="m13.5 9 3-2v6l-3-2" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>',
  audio: '<path d="M8 15.5a2.5 2.5 0 1 1-2-2.45V6l8-2v8.5a2.5 2.5 0 1 1-2-2.45V6L8 7.1v8.4Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
};

const actionIcons = {
  copy: '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><rect x="7" y="7" width="9" height="10" rx="2" stroke="currentColor" stroke-width="1.5"/><path d="M13 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" stroke="currentColor" stroke-width="1.5"/></svg>',
  download: '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M10 3v9m0 0-3.5-3.5M10 12l3.5-3.5M4 16.5h12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;",
  })[character]);
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

function formatDate(unixSeconds) {
  const date = new Date(unixSeconds * 1000);
  if (Number.isNaN(date.getTime())) {
    return "刚刚";
  }
  return new Intl.DateTimeFormat("zh-CN", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function fileUrl(file, download = false) {
  return `/api/files/${encodeURIComponent(file.id)}${download ? "?download=1" : ""}`;
}

function fileKind(file) {
  if (file.mime.startsWith("text/") || ["application/json", "application/xml", "application/javascript"].includes(file.mime)) {
    return { name: "文本", icon: "file", tone: "text" };
  }
  if (file.mime.startsWith("image/")) {
    return { name: "图片", icon: "image", tone: "image" };
  }
  if (file.mime.startsWith("video/")) {
    return { name: "视频", icon: "video", tone: "video" };
  }
  if (file.mime.startsWith("audio/")) {
    return { name: "音频", icon: "audio", tone: "audio" };
  }
  if (["application/zip", "application/x-rar-compressed", "application/x-7z-compressed", "application/gzip"].includes(file.mime)) {
    return { name: "压缩包", icon: "archive", tone: "archive" };
  }
  const extension = file.name.includes(".") ? file.name.split(".").pop().slice(0, 5).toUpperCase() : "文件";
  return { name: extension, icon: "file", tone: "file" };
}

function renderFileCard(file) {
  const kind = fileKind(file);
  const image = file.mime.startsWith("image/");
  const thumb = image
    ? `<div class="file-thumb image-thumb"><img src="${fileUrl(file)}" alt="${escapeHtml(file.name)}" loading="lazy"><span class="file-type-icon" hidden><svg viewBox="0 0 20 20" fill="none">${iconPaths.image}</svg></span><span class="file-type-label">图片</span></div>`
    : `<div class="file-thumb"><span class="file-type-icon"><svg viewBox="0 0 20 20" fill="none">${iconPaths[kind.icon]}</svg></span><span class="file-type-label">${escapeHtml(kind.name)}</span></div>`;

  return `<article class="file-card" data-file-id="${escapeHtml(file.id)}">
    ${thumb}
    <div class="file-info">
      <h3 class="file-name" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</h3>
      <div class="file-meta"><span>${formatBytes(file.size)}</span><span class="file-meta-separator">·</span><span>${formatDate(file.uploadedAt)}</span></div>
    </div>
    <div class="file-actions">
      <button class="file-action" type="button" data-action="copy" aria-label="复制 ${escapeHtml(file.name)}">${actionIcons.copy}<span>复制</span></button>
      <a class="file-action" href="${fileUrl(file, true)}" download="${escapeHtml(file.name)}" aria-label="下载 ${escapeHtml(file.name)}">${actionIcons.download}<span>下载</span></a>
    </div>
  </article>`;
}

function renderFiles() {
  const query = state.query.trim().toLowerCase();
  const visibleFiles = state.files.filter((file) => file.name.toLowerCase().includes(query));
  elements.fileCount.textContent = String(state.files.length);
  elements.fileGrid.dataset.view = state.view;

  if (state.files.length === 0) {
    elements.libraryCaption.textContent = "刚刚上传的内容会出现在这里";
  } else if (query) {
    elements.libraryCaption.textContent = `正在显示 ${visibleFiles.length} 个匹配结果`;
  } else {
    elements.libraryCaption.textContent = "所有内容都在你的局域网里";
  }

  if (visibleFiles.length > 0) {
    elements.fileGrid.innerHTML = visibleFiles.map(renderFileCard).join("");
    elements.emptyState.hidden = true;
  } else {
    elements.fileGrid.innerHTML = "";
    elements.emptyState.hidden = false;
    if (query && state.files.length > 0) {
      elements.emptyTitle.textContent = "没有找到匹配文件";
      elements.emptyDescription.textContent = "换一个关键词试试看";
    } else {
      elements.emptyTitle.textContent = "这里还没有文件";
      elements.emptyDescription.textContent = "从上方拖入文件，或按 Ctrl / ⌘ + V 粘贴内容";
    }
  }

  elements.fileGrid.querySelectorAll("img").forEach((image) => {
    image.addEventListener("error", () => {
      image.classList.add("is-broken");
      const fallback = image.nextElementSibling;
      if (fallback) {
        fallback.hidden = false;
      }
    });
  });
}

function showToast(message, type = "success") {
  const toast = document.createElement("div");
  toast.className = `toast ${type === "error" ? "is-error" : "is-success"}`;
  toast.textContent = message;
  elements.toastStack.append(toast);
  window.setTimeout(() => {
    toast.remove();
  }, 3200);
}

function setUploadStatus(visible, message = "正在上传") {
  elements.uploadStatus.hidden = !visible;
  elements.uploadStatusText.textContent = message;
}

function normalizeFile(file) {
  if (file.name && file.name.trim()) {
    return file;
  }
  const extension = file.type.split("/")[1] || "bin";
  const name = `粘贴文件-${new Date().toISOString().replace(/[.:]/g, "-")}.${extension}`;
  return new File([file], name, { type: file.type || "application/octet-stream", lastModified: Date.now() });
}

function textToFile(text) {
  const timestamp = new Date().toISOString().replace(/[.:]/g, "-");
  return new File([text], `粘贴文本-${timestamp}.txt`, {
    type: "text/plain;charset=utf-8",
    lastModified: Date.now(),
  });
}

async function uploadFiles(inputFiles) {
  const files = [...inputFiles].filter(Boolean).map(normalizeFile);
  if (files.length === 0) {
    return;
  }

  setUploadStatus(true, `正在上传 ${files.length} 个文件`);
  const formData = new FormData();
  files.forEach((file) => formData.append("files", file, file.name));

  try {
    const response = await fetch("/api/upload", { method: "POST", body: formData });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error || "上传失败");
    }
    await loadFiles(false);
    showToast(`已上传 ${files.length} 个文件`);
  } catch (error) {
    showToast(error.message || "上传失败，请稍后重试", "error");
  } finally {
    setUploadStatus(false);
  }
}

async function loadFiles(showError = true) {
  try {
    const response = await fetch("/api/files", { cache: "no-store" });
    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error || "读取文件列表失败");
    }
    state.files = Array.isArray(payload) ? payload : [];
    renderFiles();
  } catch (error) {
    if (showError) {
      showToast(error.message || "读取文件列表失败", "error");
    }
  }
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return true;
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.append(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  return copied;
}

async function copyFile(file) {
  try {
    const response = await fetch(fileUrl(file));
    if (!response.ok) {
      throw new Error("文件读取失败");
    }
    const blob = await response.blob();
    if (fileKind(file).tone === "text") {
      const copied = await copyText(await blob.text());
      if (!copied) {
        throw new Error("当前浏览器不支持复制文本");
      }
      showToast("文本已复制到剪贴板");
      return;
    }
    if (navigator.clipboard?.write && window.ClipboardItem) {
      const type = blob.type || file.mime || "application/octet-stream";
      await navigator.clipboard.write([new ClipboardItem({ [type]: blob })]);
      showToast(`已复制${fileKind(file).tone === "image" ? "图片" : "文件"}`);
      return;
    }
    const copied = await copyText(new URL(fileUrl(file), window.location.href).href);
    if (!copied) {
      throw new Error("当前浏览器不支持复制");
    }
    showToast("已复制文件链接");
  } catch (error) {
    showToast(error.message || "复制失败，请检查浏览器权限", "error");
  }
}

function getPointerPosition(event) {
  const rect = elements.screenCanvas.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(rect.width, event.clientX - rect.left)),
    y: Math.max(0, Math.min(rect.height, event.clientY - rect.top)),
  };
}

function buildSelection(start, end) {
  const rect = elements.screenCanvas.getBoundingClientRect();
  const x = Math.min(start.x, end.x);
  const y = Math.min(start.y, end.y);
  const width = Math.abs(start.x - end.x);
  const height = Math.abs(start.y - end.y);
  return {
    x: Math.max(0, Math.min(rect.width, x)),
    y: Math.max(0, Math.min(rect.height, y)),
    width: Math.min(width, rect.width - x),
    height: Math.min(height, rect.height - y),
  };
}

function drawScreenshot() {
  const sourceCanvas = state.screenshot.sourceCanvas;
  const canvas = elements.screenCanvas;
  if (!sourceCanvas) {
    return;
  }
  const context = canvas.getContext("2d");
  const pixelRatio = sourceCanvas.width / window.innerWidth;
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.drawImage(sourceCanvas, 0, 0);

  const selection = state.screenshot.selection;
  if (!selection || selection.width < 1 || selection.height < 1) {
    elements.screenshotToolbar.hidden = true;
    elements.selectionSize.hidden = true;
    return;
  }

  context.fillStyle = "rgba(9, 14, 24, 0.54)";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.clearRect(selection.x * pixelRatio, selection.y * pixelRatio, selection.width * pixelRatio, selection.height * pixelRatio);
  context.drawImage(
    sourceCanvas,
    selection.x * pixelRatio,
    selection.y * pixelRatio,
    selection.width * pixelRatio,
    selection.height * pixelRatio,
    selection.x * pixelRatio,
    selection.y * pixelRatio,
    selection.width * pixelRatio,
    selection.height * pixelRatio,
  );
  context.strokeStyle = "#7b8aff";
  context.lineWidth = Math.max(2, pixelRatio * 1.5);
  context.strokeRect(selection.x * pixelRatio, selection.y * pixelRatio, selection.width * pixelRatio, selection.height * pixelRatio);

  elements.selectionSize.textContent = `${Math.round(selection.width)} × ${Math.round(selection.height)}`;
  elements.selectionSize.style.left = `${Math.min(window.innerWidth - 100, selection.x + selection.width + 8)}px`;
  elements.selectionSize.style.top = `${Math.max(46, selection.y - 27)}px`;
  elements.selectionSize.hidden = false;
  elements.screenshotToolbar.hidden = selection.width < 5 || selection.height < 5;
}

function selectedScreenshotBlob() {
  const selection = state.screenshot.selection;
  const sourceCanvas = state.screenshot.sourceCanvas;
  if (!selection || !sourceCanvas || selection.width < 5 || selection.height < 5) {
    return Promise.reject(new Error("请先框选截图区域"));
  }

  const pixelRatio = sourceCanvas.width / window.innerWidth;
  const output = document.createElement("canvas");
  output.width = Math.round(selection.width * pixelRatio);
  output.height = Math.round(selection.height * pixelRatio);
  const context = output.getContext("2d");
  context.drawImage(
    sourceCanvas,
    Math.round(selection.x * pixelRatio),
    Math.round(selection.y * pixelRatio),
    output.width,
    output.height,
    0,
    0,
    output.width,
    output.height,
  );
  return new Promise((resolve, reject) => {
    output.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error("生成截图失败"));
      }
    }, "image/png");
  });
}

function closeScreenshot() {
  if (state.screenshot.stream) {
    state.screenshot.stream.getTracks().forEach((track) => track.stop());
  }
  state.screenshot.stream = null;
  state.screenshot.sourceCanvas = null;
  state.screenshot.selection = null;
  state.screenshot.start = null;
  state.screenshot.dragging = false;
  elements.screenVideo.srcObject = null;
  elements.screenshotModal.hidden = true;
  elements.screenshotToolbar.hidden = true;
  elements.selectionSize.hidden = true;
}

async function startScreenshot() {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    showToast("截图需要在 HTTPS 或 localhost 页面中打开", "error");
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { cursor: "never" },
      audio: false,
    });
    state.screenshot.stream = stream;
    elements.screenVideo.srcObject = stream;
    await elements.screenVideo.play();
    await new Promise((resolve) => {
      if (elements.screenVideo.readyState >= 2) {
        resolve();
      } else {
        elements.screenVideo.addEventListener("loadeddata", resolve, { once: true });
      }
    });

    const width = window.innerWidth;
    const height = window.innerHeight;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    const sourceCanvas = document.createElement("canvas");
    sourceCanvas.width = Math.round(width * pixelRatio);
    sourceCanvas.height = Math.round(height * pixelRatio);
    sourceCanvas.getContext("2d").drawImage(elements.screenVideo, 0, 0, sourceCanvas.width, sourceCanvas.height);
    state.screenshot.sourceCanvas = sourceCanvas;
    elements.screenCanvas.width = sourceCanvas.width;
    elements.screenCanvas.height = sourceCanvas.height;
    elements.screenshotModal.hidden = false;
    drawScreenshot();
    stream.getVideoTracks()[0]?.addEventListener("ended", closeScreenshot, { once: true });
  } catch (error) {
    closeScreenshot();
    if (error.name !== "AbortError" && error.name !== "NotAllowedError") {
      showToast("无法启动截图，请检查浏览器权限", "error");
    }
  }
}

async function copyScreenshot() {
  try {
    const blob = await selectedScreenshotBlob();
    if (!navigator.clipboard?.write || !window.ClipboardItem) {
      throw new Error("当前浏览器不支持复制图片");
    }
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    showToast("截图已复制到剪贴板");
  } catch (error) {
    showToast(error.message || "复制截图失败", "error");
  }
}

async function uploadScreenshot() {
  try {
    const blob = await selectedScreenshotBlob();
    const file = new File([blob], `截图-${new Date().toISOString().replace(/[.:]/g, "-")}.png`, { type: "image/png" });
    closeScreenshot();
    await uploadFiles([file]);
  } catch (error) {
    showToast(error.message || "上传截图失败", "error");
  }
}

elements.selectFiles.addEventListener("click", () => elements.fileInput.click());
elements.fileInput.addEventListener("change", (event) => {
  uploadFiles(event.target.files);
  event.target.value = "";
});

elements.dropZone.addEventListener("dragenter", (event) => {
  if (event.dataTransfer?.types.includes("Files")) {
    event.preventDefault();
    elements.dropZone.classList.add("is-dragging");
  }
});

elements.dropZone.addEventListener("dragover", (event) => {
  if (event.dataTransfer?.types.includes("Files")) {
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }
});

elements.dropZone.addEventListener("dragleave", (event) => {
  if (!elements.dropZone.contains(event.relatedTarget)) {
    elements.dropZone.classList.remove("is-dragging");
  }
});

elements.dropZone.addEventListener("drop", (event) => {
  event.preventDefault();
  elements.dropZone.classList.remove("is-dragging");
  uploadFiles(event.dataTransfer?.files || []);
});

document.addEventListener("paste", (event) => {
  if (!event.clipboardData) {
    return;
  }
  const pastedFiles = [...event.clipboardData.items]
    .filter((item) => item.kind === "file")
    .map((item) => item.getAsFile())
    .filter(Boolean);
  const files = pastedFiles.length > 0 ? pastedFiles : [...(event.clipboardData.files || [])];
  if (files.length > 0) {
    event.preventDefault();
    uploadFiles(files);
    return;
  }

  const text = event.clipboardData.getData("text/plain");
  const activeElement = document.activeElement;
  const isEditing = activeElement instanceof HTMLInputElement
    || activeElement instanceof HTMLTextAreaElement
    || activeElement?.isContentEditable;
  if (text && text.trim() && !isEditing) {
    event.preventDefault();
    uploadFiles([textToFile(text)]);
  }
});

elements.searchInput.addEventListener("input", (event) => {
  state.query = event.target.value;
  renderFiles();
});

elements.viewButtons.forEach((button) => {
  button.addEventListener("click", () => {
    state.view = button.dataset.view;
    elements.viewButtons.forEach((item) => {
      const active = item === button;
      item.classList.toggle("is-active", active);
      item.setAttribute("aria-pressed", String(active));
    });
    renderFiles();
  });
});

elements.fileGrid.addEventListener("click", (event) => {
  const action = event.target.closest("[data-action]");
  if (!action) {
    return;
  }
  const card = action.closest("[data-file-id]");
  const file = state.files.find((item) => item.id === card?.dataset.fileId);
  if (file && action.dataset.action === "copy") {
    copyFile(file);
  }
});

elements.screenshotButton.addEventListener("click", startScreenshot);
elements.screenshotClose.addEventListener("click", closeScreenshot);
elements.copyScreenshot.addEventListener("click", copyScreenshot);
elements.uploadScreenshot.addEventListener("click", uploadScreenshot);

elements.screenCanvas.addEventListener("pointerdown", (event) => {
  if (event.button !== 0 || elements.screenshotModal.hidden) {
    return;
  }
  state.screenshot.start = getPointerPosition(event);
  state.screenshot.selection = { ...state.screenshot.start, width: 0, height: 0 };
  state.screenshot.dragging = true;
  elements.screenCanvas.setPointerCapture(event.pointerId);
  drawScreenshot();
});

elements.screenCanvas.addEventListener("pointermove", (event) => {
  if (!state.screenshot.dragging || !state.screenshot.start) {
    return;
  }
  state.screenshot.selection = buildSelection(state.screenshot.start, getPointerPosition(event));
  drawScreenshot();
});

elements.screenCanvas.addEventListener("pointerup", (event) => {
  if (!state.screenshot.dragging) {
    return;
  }
  state.screenshot.dragging = false;
  if (elements.screenCanvas.hasPointerCapture(event.pointerId)) {
    elements.screenCanvas.releasePointerCapture(event.pointerId);
  }
  drawScreenshot();
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !elements.screenshotModal.hidden) {
    closeScreenshot();
  }
});

window.addEventListener("resize", () => {
  if (!elements.screenshotModal.hidden) {
    closeScreenshot();
  }
});

loadFiles();
