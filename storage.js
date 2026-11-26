"use strict";

let database;

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("my-study-ocr", 1);
    request.onupgradeneeded = () => {
      for (const store of ["pages", "catalog", "settings"]) request.result.createObjectStore(store);
    };
    request.onsuccess = () => {
      database = request.result;
      database.onversionchange = () => database.close();
      resolve();
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("別の画面でアプリが開いています。"));
  });
}

function readStore(name, key) {
  return new Promise((resolve, reject) => {
    const store = database.transaction(name).objectStore(name);
    const request = key === undefined ? store.getAll() : store.get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function writeStores(names, write) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(names, "readwrite");
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error || new Error("保存が中断されました。"));
    try {
      write(transaction);
    } catch (error) {
      transaction.abort();
      reject(error);
    }
  });
}

function catalogEntry({ id, book, chapter, number, text, bookmarked }) {
  return { id, book, chapter, number, text, bookmarked };
}

function writePage(transaction, record) {
  transaction.objectStore("pages").put(record, record.id);
  transaction.objectStore("catalog").put(catalogEntry(record), record.id);
}

