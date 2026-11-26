"use strict";

const byId = (id) => document.getElementById(id);
const editor = byId("editor");
const preview = byId("preview");
const cropDialog = byId("crop-dialog");
const canvas = byId("crop-canvas");
const coordinates = ["left", "top", "right", "bottom"].map(byId);
const views = [...document.querySelectorAll("[data-view]")];
const marker = /(［図表 ([1-9][0-9]*)］)/g;

// Blob と本文をまとめたレコード。URL は画面表示時だけ作り、保存対象から外す。
let page = null;
let sourceImage = null;
let sourceUrl = null;
const figureUrls = new Map();
let busy = false;
let selection = [0, 0];
let cropSession = 0;
let drag = null;

function message(id, text = "") {
  const element = byId(id);
  element.textContent = text;
  element.hidden = !text;
}

function showView(name) {
  for (const button of views) {
    const selected = button.dataset.view === name;
    button.setAttribute("aria-pressed", String(selected));
    byId(button.dataset.view).hidden = !selected;
  }
  if (name === "read") renderReading();
}

function renderReading() {
  const reader = byId("read");
  reader.replaceChildren();
  const pieces = page.text.split(marker);
  for (let index = 0; index < pieces.length; index += 3) {
    if (pieces[index]) {
      const paragraph = document.createElement("p");
      paragraph.textContent = pieces[index];
      reader.append(paragraph);
    }
    const number = Number(pieces[index + 2]);
    const url = figureUrls.get(number);
    if (!url) {
      if (pieces[index + 1]) reader.append(pieces[index + 1]);
      continue;
    }
    const label = `図表 ${number}`;
    const figure = document.createElement("figure");
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-label", `${label}を拡大`);
    const image = document.createElement("img");
    image.src = url;
    image.alt = label;
    button.append(image);
    button.addEventListener("click", () => {
      const zoomImage = byId("zoom-image");
      zoomImage.src = url;
      zoomImage.alt = label;
      byId("zoom").showModal();
    });
    const caption = document.createElement("figcaption");
    caption.textContent = label;
    figure.append(button, caption);
    reader.append(figure);
  }
  if (!reader.hasChildNodes()) reader.textContent = "本文を入力するとここに表示されます。";
}

async function loadImage(blob) {
  const url = URL.createObjectURL(blob);
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
    return { image, url };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

function displaySource(decoded) {
  if (sourceUrl) URL.revokeObjectURL(sourceUrl);
  sourceImage = decoded?.image ?? null;
  sourceUrl = decoded?.url ?? null;
  if (sourceUrl) preview.src = sourceUrl;
  else preview.removeAttribute("src");
  preview.hidden = !sourceUrl;
  byId("empty").hidden = Boolean(sourceUrl);
  message("source-name", sourceUrl ? page.source.name : "");
}

function setPage(next, decoded) {
  for (const url of figureUrls.values()) URL.revokeObjectURL(url);
  figureUrls.clear();
  page = next;
  displaySource(decoded);
  editor.value = page.text;
  editor.setSelectionRange(0, 0);
  message("paste-status");
  for (const figure of page.figures) {
    figureUrls.set(figure.id, URL.createObjectURL(figure.blob));
  }
  for (const name of metadata) byId(name).value = page[name];
  byId("workspace").hidden = false;
  showView(page.text ? "read" : "edit");
}

function cropBox() {
  const [left, top, right, bottom] = coordinates.map((input) => input.valueAsNumber / 100);
  if (![left, top, right, bottom].every(Number.isFinite) ||
      left < 0 || top < 0 || right > 1 || bottom > 1 || right <= left || bottom <= top) return null;
  return { left, top, right, bottom };
}

function paintCrop() {
  const context = canvas.getContext("2d");
  const { width, height } = canvas;
  context.clearRect(0, 0, width, height);
  context.drawImage(sourceImage, 0, 0, width, height);
  const box = cropBox();
  if (!box) return;
  const x = box.left * width;
  const y = box.top * height;
  const w = (box.right - box.left) * width;
  const h = (box.bottom - box.top) * height;
  context.fillStyle = "#14251b80";
  context.fillRect(0, 0, width, y);
  context.fillRect(0, y + h, width, height - y - h);
  context.fillRect(0, y, x, h);
  context.fillRect(x + w, y, width - x - w, h);
  context.strokeStyle = "#fff";
  context.lineWidth = 3;
  context.strokeRect(x, y, w, h);
}

function setCrop(values) {
  coordinates.forEach((input, index) => { input.value = values[index].toFixed(2); });
  paintCrop();
}

function cropPoint(event) {
  const rect = canvas.getBoundingClientRect();
  const percent = (value, size) => Math.max(0, Math.min(100, value * 100 / size));
  return [percent(event.clientX - rect.left, rect.width), percent(event.clientY - rect.top, rect.height)];
}

function openCrop() {
  if (busy || !sourceImage) return;
  cropSession += 1;
  selection = [editor.selectionStart, editor.selectionEnd];
  const scale = Math.min(1, 1200 / Math.max(sourceImage.naturalWidth, sourceImage.naturalHeight));
  canvas.width = Math.max(1, Math.round(sourceImage.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(sourceImage.naturalHeight * scale));
  message("crop-error");
  setCrop([0, 0, 100, 100]);
  cropDialog.showModal();
}

async function insertCrop() {
  const session = cropSession;
  const box = cropBox();
  if (!box) {
    message("crop-error", "左端より右端を、上端より下端を大きくし、0〜100% の範囲で指定してください。");
    return;
  }
  const output = document.createElement("canvas");
  const { naturalWidth, naturalHeight } = sourceImage;
  // 補助表示用の縮小キャンバスではなく、元画像の画素から切り出す。
  const x = Math.floor(box.left * naturalWidth);
  const y = Math.floor(box.top * naturalHeight);
  output.width = Math.min(naturalWidth, Math.ceil(box.right * naturalWidth)) - x;
  output.height = Math.min(naturalHeight, Math.ceil(box.bottom * naturalHeight)) - y;
  const button = byId("crop-add");
  button.disabled = true;
  try {
    output.getContext("2d").drawImage(sourceImage, x, y, output.width, output.height, 0, 0, output.width, output.height);
    const blob = await new Promise((resolve) => output.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("crop");
    if (!cropDialog.open || session !== cropSession) return;
    const id = page.figures.reduce((max, figure) => Math.max(max, figure.id), 0) + 1;
    page.figures.push({ id, blob });
    figureUrls.set(id, URL.createObjectURL(blob));
    // 選択範囲があっても本文を削除せず、選択の末尾へ挿入する。
    const position = selection[1];
    editor.setRangeText(`［図表 ${id}］`, position, position, "end");
    page.text = editor.value;
    cropDialog.close();
    queueSave();
    updateControls();
    renderReading();
    message("status", `図表 ${id} を挿入しました。「閲覧」で文章と一緒に確認できます。`);
  } catch {
    message("crop-error", "図表を切り出せませんでした。範囲を狭めて再試行してください。");
  } finally {
    button.disabled = false;
  }
}

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function copyText() {
  message("error");
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(page.text);
    } else {
      showView("edit");
      editor.focus();
      editor.select();
      if (!document.execCommand("copy")) throw new Error("copy");
    }
    message("status", "文章をコピーしました。");
  } catch {
    message("status");
    showView("edit");
    editor.focus();
    editor.select();
    message("error", "自動コピーに失敗しました。選択した文章を端末のメニューからコピーしてください。");
  }
}

function blobToData(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function dataToBlob({ data, type }) {
  if (typeof data !== "string" || typeof type !== "string" || !data) throw new Error("image data");
  const binary = atob(data);
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return new Blob([bytes], { type });
}

async function decodePage(record) {
  if (!record || record.version !== 1 || typeof record.text !== "string" || !Array.isArray(record.figures)) {
    throw new Error("format");
  }
  const ids = new Set();
  const figures = [];
  for (const figure of record.figures) {
    if (!Number.isSafeInteger(figure.id) || figure.id < 1 || ids.has(figure.id)) throw new Error("figure id");
    ids.add(figure.id);
    const blob = dataToBlob(figure);
    const { url } = await loadImage(blob);
    URL.revokeObjectURL(url);
    figures.push({ id: figure.id, blob });
  }
  let source = null;
  if (record.source !== null) {
    if (typeof record.source?.name !== "string") throw new Error("image name");
    source = { name: record.source.name, blob: dataToBlob(record.source) };
    const { url } = await loadImage(source.blob);
    URL.revokeObjectURL(url);
  }
  return { version: 1, text: record.text, source, figures };
}

for (const button of views) button.addEventListener("click", () => showView(button.dataset.view));
for (const button of document.querySelectorAll("[data-close]")) {
  button.addEventListener("click", () => byId(button.dataset.close).close());
}
for (const input of coordinates) input.addEventListener("input", paintCrop);
canvas.addEventListener("pointerdown", (event) => {
  if (!event.isPrimary || event.button !== 0) return;
  drag = { id: event.pointerId, point: cropPoint(event) };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener("pointermove", (event) => {
  if (drag?.id !== event.pointerId) return;
  const [x, y] = cropPoint(event);
  const [startX, startY] = drag.point;
  setCrop([Math.min(x, startX), Math.min(y, startY), Math.max(x, startX), Math.max(y, startY)]);
});
canvas.addEventListener("lostpointercapture", () => { drag = null; });
editor.addEventListener("input", () => {
  page.text = editor.value;
  queueSave();
  updateControls();
});
byId("crop-open").addEventListener("click", openCrop);
byId("crop-add").addEventListener("click", insertCrop);
byId("copy").addEventListener("click", copyText);
byId("txt").addEventListener("click", () => {
  download(new Blob([page.text], { type: "text/plain;charset=utf-8" }), "my-study-ocr.txt");
  message("status", "TXT のダウンロードを開始しました。");
});
const metadata = ["book", "chapter", "number"];
let preferences = { theme: "system", fontSize: "18" };
let catalog = [];
let ready = false;
let changed = false;
let saveTimer;
let saving = Promise.resolve(true);

function updateControls() {
  for (const id of ["library-controls", "settings-controls"]) byId(id).disabled = !ready || busy;
  byId("page-controls").disabled = busy;
  byId("crop-open").disabled = !sourceImage;
  byId("copy").disabled = byId("txt").disabled = !page?.text.trim();
  byId("bookmark").setAttribute("aria-pressed", String(Boolean(page?.bookmarked)));
}

function defaultPage(record = { source: null, text: "", figures: [] }) {
  return { ...record, id: crypto.randomUUID(), book: "", chapter: "", number: "", bookmarked: false };
}

function applyPreferences() {
  document.documentElement.dataset.theme = byId("theme").value = preferences.theme;
  document.documentElement.dataset.readSize = byId("font-size").value = preferences.fontSize;
}

const normalized = (value) => value.normalize("NFKC").toLowerCase();
const sortLabels = new Intl.Collator("ja", { numeric: true });

function updateSuggestions() {
  for (const [id, values] of [
    ["book-names", catalog.map((record) => record.book)],
    ["chapter-names", catalog.filter((record) => record.book.trim() === page?.book.trim()).map((record) => record.chapter)],
  ]) {
    const options = [...new Set(values.filter((value) => value.trim()))].sort(sortLabels.compare);
    byId(id).replaceChildren(...options.map((value) => new Option(value)));
  }
}

function renderLibrary() {
  const filter = normalized(byId("search").value.trim());
  const onlyBookmarks = byId("show-bookmarks").getAttribute("aria-pressed") === "true";
  const matches = catalog.filter((record) => {
    return (!onlyBookmarks || record.bookmarked) &&
      normalized([record.book, record.chapter, record.number, record.text].join("\n")).includes(filter);
  }).sort((left, right) => {
    return sortLabels.compare(left.book.trim(), right.book.trim()) ||
      sortLabels.compare(left.chapter.trim(), right.chapter.trim()) ||
      sortLabels.compare(left.number.trim(), right.number.trim());
  });

  const list = byId("library-list");
  const fragment = document.createDocumentFragment();
  let lastBook;
  let lastChapter;
  for (const record of matches) {
    const book = record.book.trim();
    const chapter = record.chapter.trim();
    if (book !== lastBook) {
      const heading = document.createElement("h3");
      heading.textContent = book || "未分類の教材";
      fragment.append(heading);
      lastBook = book;
      lastChapter = undefined;
    }
    if (chapter !== lastChapter) {
      const heading = document.createElement("h4");
      heading.textContent = chapter || "章未設定";
      fragment.append(heading);
      lastChapter = chapter;
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = "page-row";
    const excerpt = record.text.trim().replace(/\s+/g, " ").slice(0, 65);
    button.textContent = [record.bookmarked ? "★" : "", record.number.trim(), excerpt].filter(Boolean).join("　") || "無題のページ";
    if (record.id === page?.id) button.setAttribute("aria-current", "true");
    button.addEventListener("click", () => openPage(record.id));
    fragment.append(button);
  }
  list.replaceChildren(fragment);
  message("library-empty", matches.length ? "" :
    (filter || onlyBookmarks ? "条件に一致するページがありません。" : "新しいページを作成して教材を登録できます。"));
  updateSuggestions();
}

function queueSave() {
  changed = true;
  message("save-status", "保存待ち");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 400);
}

function flushSave() {
  clearTimeout(saveTimer);
  if (!page || !changed) return saving;
  const active = page;
  const record = { ...active, figures: [...active.figures] };
  changed = false;
  message("save-status", "保存中…");
  // トランザクションを直ちに開始し、画面がバックグラウンドに移る前にも保存を要求する。
  const operation = writeStores(["pages", "catalog"], (transaction) => writePage(transaction, record)).then(() => {
    const entry = catalogEntry(record);
    const index = catalog.findIndex(({ id }) => id === entry.id);
    if (index < 0) catalog.push(entry);
    else catalog[index] = entry;
    renderLibrary();
    if (saving === operation && page === active && !changed) message("save-status", "端末に保存済み");
    return true;
  }).catch((error) => {
    if (saving === operation && page === active) {
      changed = true;
      message("save-status", "保存できませんでした。空き容量を確認し、保存を押して再試行してください。");
    }
    console.error(error);
    return false;
  });
  saving = operation;
  return saving;
}

function setActivePage(record, decoded) {
  setPage(record, decoded);
  message("save-status", "端末に保存済み");
  renderLibrary();
  updateControls();
  byId("study-title").focus();
}

async function withBusy(action, errorMessage) {
  if (busy || !ready) return;
  busy = true;
  updateControls();
  message("error");
  try {
    await action();
  } catch (error) {
    console.error(error);
    message("error", errorMessage);
  } finally {
    busy = false;
    updateControls();
  }
}

async function openPage(id) {
  await withBusy(async () => {
    if (!await flushSave()) return;
    const record = await readStore("pages", id);
    const decoded = record.source ? await loadImage(record.source.blob).catch(() => null) : null;
    setActivePage(record, decoded);
    if (record.source && !decoded) message("error", "登録済みの元画像を表示できませんでした。");
  }, "ページを開けませんでした。");
}

async function addPage(record) {
  const decoded = record.source ? await loadImage(record.source.blob) : null;
  try {
    await writeStores(["pages", "catalog"], (transaction) => writePage(transaction, record));
  } catch (error) {
    if (decoded) URL.revokeObjectURL(decoded.url);
    throw error;
  }
  catalog.push(catalogEntry(record));
  setActivePage(record, decoded);
}

function insertText(text, start, end) {
  if (!text) {
    message("paste-status", "取り込むテキストがありません。");
    return;
  }
  editor.setRangeText(text, start, end, "end");
  page.text = editor.value;
  queueSave();
  updateControls();
  message("paste-status", "本文にテキストを取り込みました。");
}

async function pasteText() {
  const [start, end] = [editor.selectionStart, editor.selectionEnd];
  await withBusy(async () => {
    try {
      insertText(await navigator.clipboard.readText(), start, end);
    } catch {
      message("paste-status", "クリップボードを読み取れませんでした。本文欄を長押しして「ペースト」を選んでください。");
    }
  }, "テキストを取り込めませんでした。");
  editor.focus();
}

function takeFile(input) {
  const file = input.files[0];
  input.value = "";
  return file;
}

async function registerImage(input) {
  const file = takeFile(input);
  if (!file) return;
  await withBusy(async () => {
    if (page.source && !window.confirm("登録済みの元画像を差し替えますか？")) return;
    const decoded = await loadImage(file);
    page.source = { name: file.name, blob: file };
    displaySource(decoded);
    queueSave();
    await flushSave();
  }, "画像を開けませんでした。JPEG または PNG を選んでください。");
}

async function encodePage(record) {
  const { source, figures } = record;
  const encode = async (blob) => ({ type: blob.type, data: await blobToData(blob) });
  return {
    ...catalogEntry(record),
    version: 1,
    source: source ? { name: source.name, ...await encode(source.blob) } : null,
    figures: await Promise.all(figures.map(async ({ id, blob }) => ({ id, ...await encode(blob) }))),
  };
}

function validatedPreferences(value) {
  if (!value || !["system", "light", "dark"].includes(value.theme) ||
      !["16", "18", "22", "26"].includes(value.fontSize)) throw new Error("settings");
  return { theme: value.theme, fontSize: value.fontSize };
}

async function backup() {
  await withBusy(async () => {
    const saved = await flushSave();
    const records = await readStore("pages");
    if (!saved && page) {
      const index = records.findIndex(({ id }) => id === page.id);
      if (index < 0) records.push(page);
      else records[index] = page;
    }
    const pages = [];
    for (const record of records) pages.push(await encodePage(record));
    const file = new Blob([JSON.stringify({ format: "my-study-ocr", version: 2, pages, preferences })],
      { type: "application/json" });
    download(file, "my-study-ocr-backup.json");
    message("status", "バックアップファイルを作成しました。");
  }, "バックアップを作成できませんでした。");
}

async function importCapture(input) {
  const file = takeFile(input);
  if (!file) return;
  message("capture-status", "撮影した教材を取り込んでいます…");
  await withBusy(async () => {
    if (!await flushSave()) {
      message("capture-status", "編集中のページを保存してから、もう一度取り込んでください。");
      return;
    }
    const data = JSON.parse(await file.text());
    if (data?.format !== "my-study-ocr-capture-v1" || typeof data.text !== "string") {
      throw new Error("capture format");
    }
    const bytes = Uint8Array.from(atob(data.text), (character) => character.charCodeAt(0));
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const blob = dataToBlob({ data: data.image, type: "image/jpeg" });
    const record = defaultPage({ source: { name: file.name.replace(/\.json$/i, "") + ".jpg", blob }, text, figures: [] });
    await addPage(record);
    showView("edit");
    message("capture-status", "元画像と本文を新しい学習ページに保存しました。");
  }, "教材ファイルを取り込めませんでした。ショートカットで作成した JSON を選んでください。");
  if (!byId("error").hidden) message("capture-status");
}

async function restore(input) {
  const file = takeFile(input);
  if (!file) return;
  await withBusy(async () => {
    if (!await flushSave()) return;
    const data = JSON.parse(await file.text());
    if (data?.version === 1) {
      await addPage(defaultPage(await decodePage(data)));
      message("status", "旧学習ファイルを新しいページに取り込みました。");
      return;
    }
    if (data?.format !== "my-study-ocr" || data.version !== 2 || !Array.isArray(data.pages)) throw new Error("format");
    const nextPreferences = validatedPreferences(data.preferences);
    const records = [];
    const ids = new Set();
    for (const raw of data.pages) {
      if (!raw || typeof raw.id !== "string" || !raw.id || ids.has(raw.id) ||
          metadata.some((name) => typeof raw[name] !== "string") ||
          typeof raw.bookmarked !== "boolean") throw new Error("page");
      ids.add(raw.id);
      records.push({ ...catalogEntry(raw), ...await decodePage(raw) });
    }
    if (!window.confirm("現在の全教材と表示設定を、バックアップの内容に置き換えますか？")) return;
    await writeStores(["pages", "catalog", "settings"], (transaction) => {
      transaction.objectStore("pages").clear();
      transaction.objectStore("catalog").clear();
      for (const record of records) writePage(transaction, record);
      transaction.objectStore("settings").put(nextPreferences, "preferences");
    });
    closePage();
    catalog = records.map(catalogEntry);
    preferences = nextPreferences;
    applyPreferences();
    renderLibrary();
    message("status", "バックアップを復元しました。");
  }, "ファイルを復元できませんでした。現在の教材は保持されています。");
}

function closePage() {
  displaySource(null);
  for (const url of figureUrls.values()) URL.revokeObjectURL(url);
  figureUrls.clear();
  byId("read").replaceChildren();
  editor.value = "";
  page = null;
  byId("workspace").hidden = true;
}

async function initialize() {
  try {
    await openDatabase();
    catalog = await readStore("catalog");
    preferences = await readStore("settings", "preferences") ?? preferences;
    applyPreferences();
    ready = true;
    renderLibrary();
    updateControls();
  } catch (error) {
    console.error(error);
    message("error", "端末内の保存領域を開けませんでした。");
  }
  if (!("serviceWorker" in navigator)) {
    message("offline-status", "オフライン起動には HTTPS で開いてください。");
    return;
  }
  try {
    await navigator.serviceWorker.register("./sw.js");
    await navigator.serviceWorker.ready;
    message("offline-status", "オフラインで起動できます。iPhone では共有メニューからホーム画面へ追加できます。");
  } catch (error) {
    console.error(error);
    message("offline-status", "オフライン起動の準備に失敗しました。オンラインで開き直してください。");
  }
}

for (const [button, input] of [["take", "camera"], ["choose", "picker"]]) {
  byId(button).addEventListener("click", () => byId(input).click());
  byId(input).addEventListener("change", (event) => registerImage(event.currentTarget));
}
for (const name of metadata) {
  byId(name).addEventListener("input", (event) => {
    page[name] = event.currentTarget.value;
    updateSuggestions();
    queueSave();
  });
}
byId("search").addEventListener("input", renderLibrary);
byId("show-bookmarks").addEventListener("click", (event) => {
  const button = event.currentTarget;
  button.setAttribute("aria-pressed", String(button.getAttribute("aria-pressed") !== "true"));
  renderLibrary();
});
byId("bookmark").addEventListener("click", () => {
  page.bookmarked = !page.bookmarked;
  updateControls();
  queueSave();
});
byId("save-now").addEventListener("click", flushSave);
byId("paste").addEventListener("click", pasteText);
byId("pick-text").addEventListener("click", () => byId("text-file").click());
byId("text-file").addEventListener("change", (event) => {
  const file = takeFile(event.currentTarget);
  if (!file) return;
  const [start, end] = [editor.selectionStart, editor.selectionEnd];
  void withBusy(async () => insertText(await file.text(), start, end), "TXT を開けませんでした。");
});
byId("new-page").addEventListener("click", () => withBusy(async () => {
  if (await flushSave()) await addPage(defaultPage());
}, "新しいページを作成できませんでした。"));
byId("import-capture").addEventListener("click", () => byId("capture-file").click());
byId("capture-file").addEventListener("change", (event) => importCapture(event.currentTarget));
byId("delete-page").addEventListener("click", () => withBusy(async () => {
  if (!window.confirm("このページを削除しますか？")) return;
  clearTimeout(saveTimer);
  await saving;
  const { id } = page;
  await writeStores(["pages", "catalog"], (transaction) => {
    transaction.objectStore("pages").delete(id);
    transaction.objectStore("catalog").delete(id);
  });
  changed = false;
  catalog = catalog.filter((record) => record.id !== id);
  closePage();
  renderLibrary();
  byId("new-page").focus();
}, "ページを削除できませんでした。"));
for (const id of ["theme", "font-size"]) {
  byId(id).addEventListener("change", () => withBusy(async () => {
    const next = { theme: byId("theme").value, fontSize: byId("font-size").value };
    try {
      await writeStores(["settings"], (transaction) => transaction.objectStore("settings").put(next, "preferences"));
      preferences = next;
    } finally {
      applyPreferences();
    }
  }, "表示設定を保存できませんでした。"));
}
byId("backup").addEventListener("click", backup);
byId("restore").addEventListener("click", () => byId("project").click());
byId("project").addEventListener("change", (event) => restore(event.currentTarget));
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") void flushSave();
});
window.addEventListener("pagehide", () => void flushSave());
void initialize();
