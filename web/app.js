const state = {
  files: [],
  view: readStoredView(),
  query: "",
  selectedIds: new Set(),
  auth: { required: false, authenticated: false },
  events: null,
  eventRetryTimer: null,
  pollingTimer: null,
  trash: [],
  uploads: {
    queue: [],
    active: new Set(),
    lastFailed: null,
    cancelled: false,
  },
  screenshot: {
    stream: null,
    sourceCanvas: null,
    selection: null,
    start: null,
    dragging: false,
  },
  viewer: {
    file: null,
    text: "",
  },
};

const elements = {
  dropZone: document.querySelector("#drop-zone"),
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
  cancelUpload: document.querySelector("#cancel-upload"),
  retryUpload: document.querySelector("#retry-upload"),
  selectionToolbar: document.querySelector("#selection-toolbar"),
  selectionCount: document.querySelector("#selection-count"),
  deleteSelected: document.querySelector("#delete-selected"),
  storageSummary: document.querySelector("#storage-summary"),
  trashButton: document.querySelector("#trash-button"),
  toastStack: document.querySelector("#toast-stack"),
  authGate: document.querySelector("#auth-gate"),
  authForm: document.querySelector("#auth-form"),
  authToken: document.querySelector("#auth-token"),
  authError: document.querySelector("#auth-error"),
  trashModal: document.querySelector("#trash-modal"),
  trashClose: document.querySelector("#trash-close"),
  trashList: document.querySelector("#trash-list"),
  pasteContextMenu: document.querySelector("#paste-context-menu"),
  pasteContextAction: document.querySelector("#paste-context-action"),
  nativePasteTarget: document.querySelector("#native-paste-target"),
  fileViewerModal: document.querySelector("#file-viewer-modal"),
  fileViewerClose: document.querySelector("#file-viewer-close"),
  fileViewerTitle: document.querySelector("#file-viewer-title"),
  fileViewerMeta: document.querySelector("#file-viewer-meta"),
  fileViewerContent: document.querySelector("#file-viewer-content"),
  fileViewerCopy: document.querySelector("#file-viewer-copy"),
  fileViewerOpen: document.querySelector("#file-viewer-open"),
  fileViewerDownload: document.querySelector("#file-viewer-download"),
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
  open: '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M11 3h6v6M17 3l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M15 11v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  view: '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M2.8 10s2.5-4.5 7.2-4.5 7.2 4.5 7.2 4.5-2.5 4.5-7.2 4.5S2.8 10 2.8 10Z" stroke="currentColor" stroke-width="1.5"/><circle cx="10" cy="10" r="2" stroke="currentColor" stroke-width="1.5"/></svg>',
  download: '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M10 3v9m0 0-3.5-3.5M10 12l3.5-3.5M4 16.5h12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  delete: '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M4 6h12m-9 0V4h6v2m-7 0 .7 10h6.6L14 6M8 9v4m4-4v4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

function readStoredView() {
  try {
    return localStorage.getItem("lan-share-view") === "list" ? "list" : "grid";
  } catch {
    return "grid";
  }
}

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
  return (value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)) + " " + units[index];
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

function fileUrl(file, download) {
  return "/api/files/" + encodeURIComponent(file.id) + (download ? "?download=1" : "");
}

function thumbnailUrl(file) {
  return "/api/files/" + encodeURIComponent(file.id) + "/thumbnail";
}

function isMarkdownFile(file) {
  return ["text/markdown", "text/x-markdown"].includes(file.mime)
    || /\.(md|markdown|mdown|mkdn|mkd)$/i.test(file.name);
}

function isTextFile(file) {
  return isMarkdownFile(file)
    || file.mime.startsWith("text/")
    || [
      "application/json",
      "application/xml",
      "application/javascript",
      "application/x-javascript",
      "application/toml",
      "application/yaml",
      "application/x-yaml",
    ].includes(file.mime)
    || /\.(txt|log|json|xml|csv|tsv|yaml|yml|toml|ini|conf|cfg|js|ts|css|html|htm|sh|bat|cmd|ps1|rs|py|java|c|cpp|h|hpp)$/i.test(file.name);
}

function fileKind(file) {
  if (isTextFile(file)) {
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

function inlineMarkdown(value) {
  const codeSpans = [];
  let output = value.replace(/`([^`\n]+)`/g, (_, code) => {
    const token = "@@LAN_SHARE_CODE_" + codeSpans.length + "@@";
    codeSpans.push("<code>" + code + "</code>");
    return token;
  });
  output = output.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    '<a href="$2" target="_blank" rel="noreferrer noopener">$1</a>',
  );
  output = output.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  output = output.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  output = output.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
  output = output.replace(/_([^_\n]+)_/g, "<em>$1</em>");
  return output.replace(/@@LAN_SHARE_CODE_(\d+)@@/g, (_, index) => codeSpans[Number(index)]);
}

function renderMarkdown(text) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const html = [];
  const paragraph = [];
  let listType = null;
  let inCode = false;
  let codeLines = [];

  const flushParagraph = () => {
    if (paragraph.length > 0) {
      html.push("<p>" + paragraph.map((line) => inlineMarkdown(escapeHtml(line))).join("<br>") + "</p>");
      paragraph.length = 0;
    }
  };
  const closeList = () => {
    if (listType) {
      html.push("</" + listType + ">");
      listType = null;
    }
  };
  const closeCode = () => {
    if (inCode) {
      html.push("<pre><code>" + escapeHtml(codeLines.join("\n")) + "</code></pre>");
      codeLines = [];
      inCode = false;
    }
  };

  lines.forEach((line) => {
    if (inCode) {
      if (/^\s*```/.test(line)) {
        closeCode();
      } else {
        codeLines.push(line);
      }
      return;
    }
    if (/^\s*```/.test(line)) {
      flushParagraph();
      closeList();
      inCode = true;
      return;
    }
    if (!line.trim()) {
      flushParagraph();
      closeList();
      return;
    }
    const heading = line.match(/^\s*(#{1,6})\s+(.+)$/);
    if (heading) {
      flushParagraph();
      closeList();
      const level = heading[1].length;
      html.push("<h" + level + ">" + inlineMarkdown(escapeHtml(heading[2])) + "</h" + level + ">");
      return;
    }
    const unordered = line.match(/^\s*[-*+]\s+(.+)$/);
    if (unordered) {
      flushParagraph();
      if (listType !== "ul") {
        closeList();
        html.push("<ul>");
        listType = "ul";
      }
      html.push("<li>" + inlineMarkdown(escapeHtml(unordered[1])) + "</li>");
      return;
    }
    const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (ordered) {
      flushParagraph();
      if (listType !== "ol") {
        closeList();
        html.push("<ol>");
        listType = "ol";
      }
      html.push("<li>" + inlineMarkdown(escapeHtml(ordered[1])) + "</li>");
      return;
    }
    const quote = line.match(/^\s*>\s?(.*)$/);
    if (quote) {
      flushParagraph();
      closeList();
      html.push("<blockquote>" + inlineMarkdown(escapeHtml(quote[1])) + "</blockquote>");
      return;
    }
    paragraph.push(line);
  });

  flushParagraph();
  closeList();
  closeCode();
  return html.join("") || "<p>文件内容为空</p>";
}

function renderFileCard(file) {
  const kind = fileKind(file);
  const image = file.mime.startsWith("image/") && file.mime !== "image/svg+xml";
  const textFile = isTextFile(file);
  const primaryAction = textFile ? "view" : "open";
  const primaryLabel = textFile ? "查看" : "打开";
  const selected = state.selectedIds.has(file.id);
  const thumb = image
    ? '<div class="file-thumb image-thumb"><img src="' + thumbnailUrl(file) + '" data-original-src="' + fileUrl(file) + '" alt="' + escapeHtml(file.name) + '" loading="lazy"><span class="file-type-icon" hidden><svg viewBox="0 0 20 20" fill="none">' + iconPaths.image + '</svg></span><span class="file-type-label">图片</span></div>'
    : '<div class="file-thumb"><span class="file-type-icon"><svg viewBox="0 0 20 20" fill="none">' + iconPaths[kind.icon] + '</svg></span><span class="file-type-label">' + escapeHtml(kind.name) + '</span></div>';
  return '<article class="file-card" data-file-id="' + escapeHtml(file.id) + '">'
    + '<input class="file-select" type="checkbox" data-action="select" aria-label="选择 ' + escapeHtml(file.name) + '"' + (selected ? " checked" : "") + '>'
    + thumb
    + '<div class="file-info"><h3 class="file-name is-viewable" data-action="' + primaryAction + '" role="button" tabindex="0" title="' + escapeHtml(file.name) + '">' + escapeHtml(file.name) + '</h3>'
    + '<div class="file-meta"><span>' + formatBytes(file.size) + '</span><span class="file-meta-separator">·</span><span>' + formatDate(file.uploadedAt) + '</span></div></div>'
    + '<div class="file-actions">'
    + '<button class="file-action" type="button" data-action="copy" aria-label="复制 ' + escapeHtml(file.name) + '">' + actionIcons.copy + '<span>复制</span></button>'
    + '<button class="file-action" type="button" data-action="' + primaryAction + '" aria-label="' + primaryLabel + ' ' + escapeHtml(file.name) + '">' + actionIcons[primaryAction] + '<span>' + primaryLabel + '</span></button>'
    + '<a class="file-action" href="' + fileUrl(file, true) + '" download="' + escapeHtml(file.name) + '" aria-label="下载 ' + escapeHtml(file.name) + '">' + actionIcons.download + '<span>下载</span></a>'
    + '<button class="file-action" type="button" data-action="delete" aria-label="删除 ' + escapeHtml(file.name) + '">' + actionIcons.delete + '<span>删除</span></button>'
    + "</div></article>";
}

function renderFiles() {
  const query = state.query.trim().toLowerCase();
  const visibleFiles = state.files.filter((file) => file.name.toLowerCase().includes(query));
  state.selectedIds.forEach((id) => {
    if (!state.files.some((file) => file.id === id)) {
      state.selectedIds.delete(id);
    }
  });
  elements.fileCount.textContent = String(state.files.length);
  elements.fileGrid.dataset.view = state.view;
  elements.libraryCaption.textContent = state.files.length === 0
    ? "刚刚上传的内容会出现在这里"
    : query ? "正在显示 " + visibleFiles.length + " 个匹配结果" : "所有内容都在你的局域网里";
  if (visibleFiles.length > 0) {
    elements.fileGrid.innerHTML = visibleFiles.map(renderFileCard).join("");
    elements.emptyState.hidden = true;
  } else {
    elements.fileGrid.innerHTML = "";
    elements.emptyState.hidden = false;
    elements.emptyTitle.textContent = query && state.files.length > 0 ? "没有找到匹配文件" : "这里还没有文件";
    elements.emptyDescription.textContent = query && state.files.length > 0
      ? "换一个关键词试试看"
      : "从上方拖入文件，或按 Ctrl / ⌘ + V 粘贴内容";
  }
  elements.fileGrid.querySelectorAll("img[data-original-src]").forEach((image) => {
    image.addEventListener("error", () => {
      if (image.dataset.fallbackUsed !== "true") {
        image.dataset.fallbackUsed = "true";
        image.src = image.dataset.originalSrc;
        return;
      }
      image.classList.add("is-broken");
      const fallback = image.nextElementSibling;
      if (fallback) {
        fallback.hidden = false;
      }
    });
  });
  updateSelectionToolbar();
}

function updateSelectionToolbar() {
  const count = state.selectedIds.size;
  elements.selectionToolbar.hidden = count === 0;
  elements.selectionCount.textContent = "已选择 " + count + " 个文件";
}

function showToast(message, type) {
  const toast = document.createElement("div");
  toast.className = "toast " + (type === "error" ? "is-error" : "is-success");
  toast.textContent = message;
  elements.toastStack.append(toast);
  window.setTimeout(() => toast.remove(), 3200);
}

function updateUploadStatus() {
  const activeJobs = [...state.uploads.active];
  const queuedCount = state.uploads.queue.length;
  if (activeJobs.length === 0 && queuedCount === 0 && !state.uploads.lastFailed) {
    elements.uploadStatus.hidden = true;
    return;
  }
  elements.uploadStatus.hidden = false;
  if (activeJobs.length > 0) {
    const progress = Math.round(activeJobs.reduce((sum, job) => sum + job.progress, 0) / activeJobs.length);
    const queuedText = queuedCount > 0 ? "，排队 " + queuedCount + " 批" : "";
    elements.uploadStatusText.textContent = "正在上传 " + progress + "%" + queuedText;
    elements.cancelUpload.hidden = false;
    elements.retryUpload.hidden = true;
  } else if (queuedCount > 0) {
    elements.uploadStatusText.textContent = "等待上传 " + queuedCount + " 个文件";
    elements.cancelUpload.hidden = false;
    elements.retryUpload.hidden = true;
  } else {
    elements.uploadStatusText.textContent = "上传失败，可以重试";
    elements.cancelUpload.hidden = true;
    elements.retryUpload.hidden = false;
  }
}

function normalizeFile(file) {
  if (file.name && file.name.trim()) {
    return file;
  }
  const extension = file.type.split("/")[1] || "bin";
  const name = "粘贴文件-" + new Date().toISOString().replace(/[.:]/g, "-") + "." + extension;
  return new File([file], name, { type: file.type || "application/octet-stream", lastModified: Date.now() });
}

function textToFile(text) {
  const timestamp = new Date().toISOString().replace(/[.:]/g, "-");
  return new File([text], "粘贴文本-" + timestamp + ".txt", {
    type: "text/plain;charset=utf-8",
    lastModified: Date.now(),
  });
}

function isEditingElement(element) {
  return element instanceof HTMLInputElement
    || element instanceof HTMLTextAreaElement
    || element?.isContentEditable;
}

function canReadClipboardDirectly() {
  return window.isSecureContext && Boolean(navigator.clipboard?.read || navigator.clipboard?.readText);
}

function clipboardFiles(clipboardData) {
  const itemFiles = [...(clipboardData.items || [])]
    .filter((item) => item.kind === "file")
    .map((item) => item.getAsFile())
    .filter(Boolean);
  return itemFiles.length > 0 ? itemFiles : [...(clipboardData.files || [])];
}

function enqueueClipboardData(clipboardData) {
  const files = clipboardFiles(clipboardData);
  if (files.length > 0) {
    enqueueUpload(files);
    return true;
  }
  const text = clipboardData.getData("text/plain");
  if (text && text.trim()) {
    enqueueUpload([textToFile(text)]);
    return true;
  }
  return false;
}

function focusNativePasteTarget() {
  elements.nativePasteTarget.textContent = "";
  elements.nativePasteTarget.focus({ preventScroll: true });
}

async function readClipboardContent() {
  if (navigator.clipboard?.read) {
    const clipboardItems = await navigator.clipboard.read();
    const files = [];
    let text = "";
    for (const clipboardItem of clipboardItems) {
      for (const type of clipboardItem.types) {
        if (type === "text/plain") {
          text = await (await clipboardItem.getType(type)).text();
          continue;
        }
        if (type === "text/html") {
          continue;
        }
        const blob = await clipboardItem.getType(type);
        if (blob.size > 0) {
          files.push(new File([blob], "", { type, lastModified: Date.now() }));
        }
      }
    }
    if (files.length > 0) {
      return { files, text: "" };
    }
    return { files: [], text };
  }
  if (navigator.clipboard?.readText) {
    return { files: [], text: await navigator.clipboard.readText() };
  }
  throw new Error("当前浏览器不支持读取剪贴板，请使用 Ctrl / ⌘ + V");
}

async function pasteFromClipboard() {
  try {
    const { files, text } = await readClipboardContent();
    if (files.length > 0) {
      enqueueUpload(files);
      return;
    }
    if (text && text.trim()) {
      enqueueUpload([textToFile(text)]);
      return;
    }
    showToast("剪贴板没有可上传的内容", "error");
  } catch (error) {
    showToast(error.message || "读取剪贴板失败，请检查浏览器权限", "error");
  }
}

function closePasteContextMenu() {
  elements.pasteContextMenu.hidden = true;
}

function openPasteContextMenu(clientX, clientY) {
  elements.pasteContextMenu.hidden = false;
  const menuRect = elements.pasteContextMenu.getBoundingClientRect();
  const left = Math.min(clientX, window.innerWidth - menuRect.width - 10);
  const top = Math.min(clientY, window.innerHeight - menuRect.height - 10);
  elements.pasteContextMenu.style.left = Math.max(10, left) + "px";
  elements.pasteContextMenu.style.top = Math.max(10, top) + "px";
  elements.pasteContextAction.focus();
}

function enqueueUpload(inputFiles) {
  const files = [...inputFiles].filter(Boolean).map(normalizeFile);
  if (files.length === 0) {
    return;
  }
  files.forEach((file) => {
    state.uploads.queue.push({ files: [file], progress: 0, xhr: null });
  });
  state.uploads.lastFailed = null;
  processUploadQueue();
}

function processUploadQueue() {
  while (state.uploads.active.size < 2 && state.uploads.queue.length > 0) {
    const job = state.uploads.queue.shift();
    state.uploads.active.add(job);
    void runUploadJob(job);
  }
  updateUploadStatus();
}

async function runUploadJob(job) {
  try {
    await uploadBatch(job);
    await Promise.all([loadFiles(false), loadStorage(false)]);
    showToast("已上传 " + job.files.length + " 个文件");
  } catch (error) {
    if (!error.aborted && !state.uploads.cancelled) {
      state.uploads.lastFailed = job;
      showToast(error.message || "上传失败，请稍后重试", "error");
    }
  } finally {
    state.uploads.active.delete(job);
    job.xhr = null;
    if (state.uploads.active.size === 0) {
      state.uploads.cancelled = false;
    }
    processUploadQueue();
  }
}

function uploadBatch(job) {
  const formData = new FormData();
  job.files.forEach((file) => formData.append("files", file, file.name));
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    job.xhr = xhr;
    xhr.open("POST", "/api/files");
    xhr.responseType = "text";
    xhr.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable) {
        job.progress = Math.round(event.loaded / event.total * 100);
        updateUploadStatus();
      }
    });
    xhr.addEventListener("load", () => {
      let payload = {};
      if (xhr.responseText) {
        try {
          payload = JSON.parse(xhr.responseText);
        } catch {
          payload = {};
        }
      }
      if (xhr.status === 401) {
        showAuthGate();
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new Error(payload?.error || "上传失败"));
        return;
      }
      resolve(payload);
    });
    xhr.addEventListener("error", () => reject(new Error("网络连接失败，请检查局域网连接")));
    xhr.addEventListener("timeout", () => reject(new Error("上传超时，请重试")));
    xhr.addEventListener("abort", () => reject({ aborted: true }));
    xhr.send(formData);
  });
}

function cancelUploads() {
  state.uploads.cancelled = true;
  state.uploads.queue = [];
  state.uploads.lastFailed = null;
  state.uploads.active.forEach((job) => job.xhr?.abort());
  updateUploadStatus();
}

function retryUpload() {
  const failed = state.uploads.lastFailed;
  state.uploads.lastFailed = null;
  if (failed) {
    enqueueUpload(failed.files);
  }
}

async function apiFetch(url, options) {
  const response = await fetch(url, Object.assign({ cache: "no-store" }, options || {}));
  if (response.status === 401) {
    showAuthGate();
    throw new Error("请输入访问令牌");
  }
  return response;
}

async function loadFiles(showError = true) {
  try {
    const response = await apiFetch("/api/files");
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

async function loadStorage(showError = true) {
  try {
    const response = await apiFetch("/api/storage");
    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error || "读取存储空间失败");
    }
    elements.storageSummary.textContent = "已共享 " + payload.fileCount + " 个文件 · 占用 " + formatBytes(payload.totalBytes) + " · 可用 " + formatBytes(payload.availableBytes) + " · 回收站 " + payload.trashCount + " 个";
  } catch (error) {
    if (showError) {
      showToast(error.message || "读取存储空间失败", "error");
    }
  }
}

async function loadTrash(showError = true) {
  try {
    const response = await apiFetch("/api/trash");
    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error || "读取回收站失败");
    }
    state.trash = Array.isArray(payload) ? payload : [];
    renderTrash();
  } catch (error) {
    if (showError) {
      showToast(error.message || "读取回收站失败", "error");
    }
  }
}

function renderTrash() {
  if (state.trash.length === 0) {
    elements.trashList.innerHTML = '<div class="trash-empty">回收站是空的</div>';
    return;
  }
  elements.trashList.innerHTML = state.trash.map((item) => '<div class="trash-item" data-trash-id="' + escapeHtml(item.id) + '">'
    + '<div class="trash-item-info"><div class="trash-item-name" title="' + escapeHtml(item.name) + '">' + escapeHtml(item.name) + '</div>'
    + '<div class="trash-item-meta">' + formatBytes(item.size) + " · 删除于 " + formatDate(item.deletedAt) + '</div></div>'
    + '<div class="trash-item-actions"><button class="status-action" type="button" data-trash-action="restore">恢复</button>'
    + '<button class="status-action" type="button" data-trash-action="delete">彻底删除</button></div></div>').join("");
}

async function deleteFiles(ids) {
  const uniqueIds = [...new Set(ids)].filter(Boolean);
  if (uniqueIds.length === 0 || !window.confirm("确定把 " + uniqueIds.length + " 个文件移入回收站吗？")) {
    return;
  }
  try {
    const response = await apiFetch("/api/files", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: uniqueIds }),
    });
    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error || "删除失败");
    }
    uniqueIds.forEach((id) => state.selectedIds.delete(id));
    await Promise.all([loadFiles(false), loadStorage(false)]);
    if (!elements.trashModal.hidden) {
      await loadTrash(false);
    }
    showToast("已移入回收站 " + (payload.deleted?.length || uniqueIds.length) + " 个文件");
  } catch (error) {
    showToast(error.message || "删除失败", "error");
  }
}

async function restoreTrash(id) {
  try {
    const response = await apiFetch("/api/trash/" + encodeURIComponent(id) + "/restore", { method: "POST" });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error || "恢复失败");
    }
    await Promise.all([loadFiles(false), loadStorage(false), loadTrash(false)]);
    showToast("文件已恢复");
  } catch (error) {
    showToast(error.message || "恢复失败", "error");
  }
}

async function permanentlyDeleteTrash(id) {
  if (!window.confirm("彻底删除后无法恢复，确定继续吗？")) {
    return;
  }
  try {
    const response = await apiFetch("/api/trash/" + encodeURIComponent(id), { method: "DELETE" });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error || "彻底删除失败");
    }
    await Promise.all([loadStorage(false), loadTrash(false)]);
    showToast("文件已彻底删除");
  } catch (error) {
    showToast(error.message || "彻底删除失败", "error");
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
    const response = await apiFetch(fileUrl(file));
    if (!response.ok) {
      throw new Error("文件读取失败");
    }
    const blob = await response.blob();
    if (isTextFile(file)) {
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
      showToast("已复制" + (fileKind(file).tone === "image" ? "图片" : "文件"));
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

function openFile(file) {
  const url = fileUrl(file);
  // Delegate the action to the browser client by opening the shared URL.
  const openedWindow = window.open(url, "_blank");
  if (openedWindow) {
    openedWindow.opener = null;
    showToast("已在浏览器客户端打开资源");
    return;
  }

  // Respect popup blockers with a normal user-initiated link fallback.
  const link = document.createElement("a");
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.click();
  showToast("已在浏览器客户端打开资源");
}

function closeFileViewer() {
  state.viewer.file = null;
  state.viewer.text = "";
  elements.fileViewerModal.hidden = true;
  elements.fileViewerContent.replaceChildren();
}

async function viewFile(file) {
  if (!isTextFile(file)) {
    await openFile(file);
    return;
  }
  try {
    const response = await apiFetch(fileUrl(file));
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error || "读取文件内容失败");
    }
    const text = await response.text();
    state.viewer.file = file;
    state.viewer.text = text;
    elements.fileViewerTitle.textContent = file.name;
    elements.fileViewerMeta.textContent = formatBytes(file.size) + " · " + (isMarkdownFile(file) ? "Markdown" : "纯文本");
    elements.fileViewerContent.className = "file-viewer-content " + (isMarkdownFile(file) ? "is-markdown" : "is-plain");
    if (isMarkdownFile(file)) {
      elements.fileViewerContent.innerHTML = renderMarkdown(text);
    } else {
      elements.fileViewerContent.textContent = text;
    }
    elements.fileViewerDownload.href = fileUrl(file, true);
    elements.fileViewerDownload.download = file.name;
    elements.fileViewerModal.hidden = false;
  } catch (error) {
    showToast(error.message || "读取文件内容失败", "error");
  }
}

async function copyViewedFile() {
  if (!state.viewer.file) {
    return;
  }
  try {
    if (!await copyText(state.viewer.text)) {
      throw new Error("当前浏览器不支持复制文本");
    }
    showToast("文件内容已复制到剪贴板");
  } catch (error) {
    showToast(error.message || "复制内容失败", "error");
  }
}

function showAuthGate() {
  if (!state.auth.required) {
    return;
  }
  state.auth.authenticated = false;
  closeEvents();
  elements.authGate.hidden = false;
  window.setTimeout(() => elements.authToken.focus(), 0);
}

async function loadSession() {
  const response = await fetch("/api/session", { cache: "no-store" });
  const payload = await response.json();
  state.auth.required = Boolean(payload.required);
  state.auth.authenticated = Boolean(payload.authenticated);
  if (state.auth.required && !state.auth.authenticated) {
    showAuthGate();
    return;
  }
  elements.authGate.hidden = true;
  connectEvents();
  await Promise.all([loadFiles(), loadStorage()]);
}

async function submitAuth(event) {
  event.preventDefault();
  elements.authError.hidden = true;
  const token = elements.authToken.value.trim();
  if (!token) {
    return;
  }
  try {
    const response = await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error || "令牌不正确");
    }
    state.auth.authenticated = true;
    elements.authToken.value = "";
    elements.authGate.hidden = true;
    connectEvents();
    await Promise.all([loadFiles(), loadStorage()]);
  } catch (error) {
    elements.authError.textContent = error.message || "令牌不正确";
    elements.authError.hidden = false;
  }
}

function closeEvents() {
  if (state.events) {
    state.events.close();
    state.events = null;
  }
  if (state.eventRetryTimer) {
    window.clearTimeout(state.eventRetryTimer);
    state.eventRetryTimer = null;
  }
  if (state.pollingTimer) {
    window.clearInterval(state.pollingTimer);
    state.pollingTimer = null;
  }
}

function connectEvents() {
  closeEvents();
  if (window.EventSource) {
    const events = new EventSource("/api/events");
    state.events = events;
    events.addEventListener("change", () => {
      void Promise.all([loadFiles(false), loadStorage(false)]);
      if (!elements.trashModal.hidden) {
        void loadTrash(false);
      }
    });
    events.onerror = () => {
      events.close();
      state.events = null;
      state.eventRetryTimer = window.setTimeout(connectEvents, 4000);
    };
    return;
  }
  state.pollingTimer = window.setInterval(() => {
    void Promise.all([loadFiles(false), loadStorage(false)]);
  }, 8000);
}

function getScreenMetrics() {
  const rect = elements.screenCanvas.getBoundingClientRect();
  const source = state.screenshot.sourceCanvas;
  if (!source || source.width === 0 || source.height === 0) {
    return null;
  }
  const scale = Math.min(rect.width / source.width, rect.height / source.height);
  const displayWidth = source.width * scale;
  const displayHeight = source.height * scale;
  return {
    rect,
    scale,
    displayWidth,
    displayHeight,
    offsetX: (rect.width - displayWidth) / 2,
    offsetY: (rect.height - displayHeight) / 2,
    backingScale: elements.screenCanvas.width / rect.width,
  };
}

function getPointerPosition(event) {
  const metrics = getScreenMetrics();
  if (!metrics) {
    return { x: 0, y: 0 };
  }
  return {
    x: Math.max(metrics.offsetX, Math.min(metrics.offsetX + metrics.displayWidth, event.clientX - metrics.rect.left)),
    y: Math.max(metrics.offsetY, Math.min(metrics.offsetY + metrics.displayHeight, event.clientY - metrics.rect.top)),
  };
}

function buildSelection(start, end) {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(start.x - end.x),
    height: Math.abs(start.y - end.y),
  };
}

function drawScreenshot() {
  const sourceCanvas = state.screenshot.sourceCanvas;
  const canvas = elements.screenCanvas;
  const metrics = getScreenMetrics();
  if (!sourceCanvas || !metrics) {
    return;
  }
  const context = canvas.getContext("2d");
  const backingScale = metrics.backingScale;
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#121723";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(sourceCanvas, metrics.offsetX * backingScale, metrics.offsetY * backingScale, metrics.displayWidth * backingScale, metrics.displayHeight * backingScale);
  const selection = state.screenshot.selection;
  if (!selection || selection.width < 1 || selection.height < 1) {
    elements.screenshotToolbar.hidden = true;
    elements.selectionSize.hidden = true;
    return;
  }
  context.fillStyle = "rgba(9, 14, 24, 0.54)";
  context.fillRect(0, 0, canvas.width, canvas.height);
  const sourceX = (selection.x - metrics.offsetX) / metrics.scale;
  const sourceY = (selection.y - metrics.offsetY) / metrics.scale;
  const sourceWidth = selection.width / metrics.scale;
  const sourceHeight = selection.height / metrics.scale;
  context.clearRect(selection.x * backingScale, selection.y * backingScale, selection.width * backingScale, selection.height * backingScale);
  context.drawImage(sourceCanvas, sourceX, sourceY, sourceWidth, sourceHeight, selection.x * backingScale, selection.y * backingScale, selection.width * backingScale, selection.height * backingScale);
  context.strokeStyle = "#7b8aff";
  context.lineWidth = Math.max(2, backingScale * 1.5);
  context.strokeRect(selection.x * backingScale, selection.y * backingScale, selection.width * backingScale, selection.height * backingScale);
  elements.selectionSize.textContent = Math.round(sourceWidth) + " × " + Math.round(sourceHeight);
  elements.selectionSize.style.left = Math.min(window.innerWidth - 100, selection.x + selection.width + 8) + "px";
  elements.selectionSize.style.top = Math.max(46, selection.y - 27) + "px";
  elements.selectionSize.hidden = false;
  elements.screenshotToolbar.hidden = selection.width < 5 || selection.height < 5;
}

function selectedScreenshotBlob() {
  const selection = state.screenshot.selection;
  const sourceCanvas = state.screenshot.sourceCanvas;
  const metrics = getScreenMetrics();
  if (!selection || !sourceCanvas || !metrics || selection.width < 5 || selection.height < 5) {
    return Promise.reject(new Error("请先框选截图区域"));
  }
  const sourceX = Math.round((selection.x - metrics.offsetX) / metrics.scale);
  const sourceY = Math.round((selection.y - metrics.offsetY) / metrics.scale);
  const sourceWidth = Math.round(selection.width / metrics.scale);
  const sourceHeight = Math.round(selection.height / metrics.scale);
  const output = document.createElement("canvas");
  output.width = Math.max(1, sourceWidth);
  output.height = Math.max(1, sourceHeight);
  output.getContext("2d").drawImage(sourceCanvas, sourceX, sourceY, output.width, output.height, 0, 0, output.width, output.height);
  return new Promise((resolve, reject) => {
    output.toBlob((blob) => blob ? resolve(blob) : reject(new Error("生成截图失败")), "image/png");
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
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: { cursor: "never" }, audio: false });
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
    const sourceCanvas = document.createElement("canvas");
    sourceCanvas.width = elements.screenVideo.videoWidth;
    sourceCanvas.height = elements.screenVideo.videoHeight;
    sourceCanvas.getContext("2d").drawImage(elements.screenVideo, 0, 0, sourceCanvas.width, sourceCanvas.height);
    state.screenshot.sourceCanvas = sourceCanvas;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 3);
    elements.screenCanvas.width = Math.round(window.innerWidth * pixelRatio);
    elements.screenCanvas.height = Math.round(window.innerHeight * pixelRatio);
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

function uploadScreenshot() {
  selectedScreenshotBlob().then((blob) => {
    const file = new File([blob], "截图-" + new Date().toISOString().replace(/[.:]/g, "-") + ".png", { type: "image/png" });
    closeScreenshot();
    enqueueUpload([file]);
  }).catch((error) => showToast(error.message || "上传截图失败", "error"));
}

elements.selectFiles.addEventListener("click", () => elements.fileInput.click());
elements.fileInput.addEventListener("change", (event) => {
  enqueueUpload(event.target.files);
  event.target.value = "";
});
elements.cancelUpload.addEventListener("click", cancelUploads);
elements.retryUpload.addEventListener("click", retryUpload);
elements.deleteSelected.addEventListener("click", () => deleteFiles([...state.selectedIds]));
elements.trashButton.addEventListener("click", async () => {
  elements.trashModal.hidden = false;
  await loadTrash();
});
elements.trashClose.addEventListener("click", () => {
  elements.trashModal.hidden = true;
});
elements.fileViewerClose.addEventListener("click", closeFileViewer);
elements.fileViewerCopy.addEventListener("click", copyViewedFile);
elements.fileViewerOpen.addEventListener("click", () => {
  if (state.viewer.file) {
    void openFile(state.viewer.file);
  }
});
elements.fileViewerModal.addEventListener("click", (event) => {
  if (event.target === elements.fileViewerModal) {
    closeFileViewer();
  }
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
  enqueueUpload(event.dataTransfer?.files || []);
});

elements.dropZone.addEventListener("contextmenu", (event) => {
  if (event.target instanceof Element && event.target.closest("button, input, a")) {
    return;
  }
  if (!canReadClipboardDirectly()) {
    closePasteContextMenu();
    focusNativePasteTarget();
    return;
  }
  event.preventDefault();
  openPasteContextMenu(event.clientX, event.clientY);
});
elements.pasteContextAction.addEventListener("click", () => {
  closePasteContextMenu();
  void pasteFromClipboard();
});
document.addEventListener("click", (event) => {
  if (!elements.pasteContextMenu.hidden && !elements.pasteContextMenu.contains(event.target)) {
    closePasteContextMenu();
  }
});

document.addEventListener("paste", (event) => {
  if (!event.clipboardData) {
    return;
  }
  if (event.target === elements.nativePasteTarget) {
    event.preventDefault();
    if (!enqueueClipboardData(event.clipboardData)) {
      showToast("剪贴板没有可上传的内容", "error");
    }
    elements.nativePasteTarget.textContent = "";
    elements.nativePasteTarget.blur();
    return;
  }
  if (clipboardFiles(event.clipboardData).length > 0) {
    event.preventDefault();
    enqueueClipboardData(event.clipboardData);
    return;
  }
  const text = event.clipboardData.getData("text/plain");
  if (text && text.trim() && !isEditingElement(document.activeElement)) {
    event.preventDefault();
    enqueueUpload([textToFile(text)]);
  }
});

elements.searchInput.addEventListener("input", (event) => {
  state.query = event.target.value;
  renderFiles();
});
elements.viewButtons.forEach((button) => {
  button.addEventListener("click", () => {
    state.view = button.dataset.view;
    try {
      localStorage.setItem("lan-share-view", state.view);
    } catch {
      void 0;
    }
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
  if (!file) {
    return;
  }
  if (action.dataset.action === "copy") {
    void copyFile(file);
  } else if (action.dataset.action === "view") {
    void viewFile(file);
  } else if (action.dataset.action === "open") {
    void openFile(file);
  } else if (action.dataset.action === "delete") {
    void deleteFiles([file.id]);
  }
});
elements.fileGrid.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") {
    return;
  }
  const action = event.target.closest("[data-action]");
  if (!action || action.tagName !== "H3") {
    return;
  }
  event.preventDefault();
  const card = action.closest("[data-file-id]");
  const file = state.files.find((item) => item.id === card?.dataset.fileId);
  if (!file) {
    return;
  }
  if (action.dataset.action === "view") {
    void viewFile(file);
  } else {
    void openFile(file);
  }
});
elements.fileGrid.addEventListener("change", (event) => {
  const input = event.target.closest('[data-action="select"]');
  if (!input) {
    return;
  }
  const card = input.closest("[data-file-id]");
  if (input.checked) {
    state.selectedIds.add(card.dataset.fileId);
  } else {
    state.selectedIds.delete(card.dataset.fileId);
  }
  updateSelectionToolbar();
});
elements.trashList.addEventListener("click", (event) => {
  const action = event.target.closest("[data-trash-action]");
  const item = action?.closest("[data-trash-id]");
  if (!action || !item) {
    return;
  }
  if (action.dataset.trashAction === "restore") {
    void restoreTrash(item.dataset.trashId);
  } else {
    void permanentlyDeleteTrash(item.dataset.trashId);
  }
});

elements.authForm.addEventListener("submit", submitAuth);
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
  if (event.key !== "Escape") {
    return;
  }
  if (!elements.screenshotModal.hidden) {
    closeScreenshot();
  } else if (!elements.pasteContextMenu.hidden) {
    closePasteContextMenu();
  } else if (!elements.fileViewerModal.hidden) {
    closeFileViewer();
  } else if (!elements.trashModal.hidden) {
    elements.trashModal.hidden = true;
  }
});
window.addEventListener("resize", () => {
  if (!elements.screenshotModal.hidden) {
    closeScreenshot();
  }
});
elements.viewButtons.forEach((button) => {
  const active = button.dataset.view === state.view;
  button.classList.toggle("is-active", active);
  button.setAttribute("aria-pressed", String(active));
});

void loadSession();
