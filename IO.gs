/**
 * Smart TimeTable Ver 17.7.0 (GAS版) — スプレッドシート・ドライブ連携
 *
 * シート内容そのもの（値・色・レイアウト）は Engine.gs 内の
 * buildExportSheets() が作るシートモデルが正であり、ここではその
 * モデルを Google スプレッドシートへ描画する／読み戻すだけを行う。
 * これによりスペース版の印刷用Excelと同一内容になる。
 *
 * 書き出し: スプレッドシートを作成してドライブに残し（旧IO.gsの機能維持）、
 *           あわせて .xlsx 変換した base64 を返して画面側で保存できるようにする。
 * 読み込み: アップロードされた .xlsx を Drive API で一時的に
 *           スプレッドシートへ変換し、「全体(クラス)」シートの表示値を
 *           handleImportFromValues() へ渡す。一時ファイルは必ずゴミ箱へ移す。
 *           旧形式のスプレッドシートURL指定（doPost経由）にも対応する。
 */

var TT_XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
var TT_SHEETS_MIME = "application/vnd.google-apps.spreadsheet";

// ---------------------------------------------------------------------------
// シートモデル → スプレッドシート描画
// ---------------------------------------------------------------------------
function ttRenderSheetModel_(sheet, model) {
  var maxRow = Math.max(model.maxRow, 1);
  var maxCol = Math.max(model.maxCol, 1);
  var values = [];
  var backgrounds = [];
  var fontWeights = [];
  var fontSizes = [];
  var fontColors = [];
  var hAligns = [];
  var vAligns = [];
  var wraps = [];
  var r, c;
  for (r = 0; r < maxRow; r++) {
    values.push(new Array(maxCol).fill(""));
    backgrounds.push(new Array(maxCol).fill(null));
    fontWeights.push(new Array(maxCol).fill("normal"));
    fontSizes.push(new Array(maxCol).fill(10));
    fontColors.push(new Array(maxCol).fill("#000000"));
    hAligns.push(new Array(maxCol).fill("left"));
    vAligns.push(new Array(maxCol).fill("middle"));
    wraps.push(new Array(maxCol).fill(false));
  }
  var borderCells = [];
  var patternCells = [];
  model.cells.forEach(function (m, k) {
    var parts = k.split(",");
    var row = Number(parts[0]) - 1;
    var col = Number(parts[1]) - 1;
    values[row][col] = m.v === undefined || m.v === null ? "" : m.v;
    if (m.bg) backgrounds[row][col] = m.bg;
    if (m.bold) fontWeights[row][col] = "bold";
    if (m.fontSize) fontSizes[row][col] = m.fontSize;
    if (m.fontColor) fontColors[row][col] = m.fontColor;
    if (m.align) hAligns[row][col] = m.align;
    if (m.valign) vAligns[row][col] = m.valign;
    if (m.wrap) wraps[row][col] = true;
    if (m.border) borderCells.push([row + 1, col + 1]);
    // 差分コマの印（単位2e）: xlsx版の網掛け＋太枠を、シート側では
    // 太枠（SOLID_MEDIUM）で表す。凡例はシート末尾に印字済み。
    if (m.patternMark) patternCells.push([row + 1, col + 1]);
  });

  var range = sheet.getRange(1, 1, maxRow, maxCol);
  // 「1-1」等が日付・数値に再解釈されないよう、全体を文字列形式にする
  // （スペース版 xlsx.ts の numFmt "@" と同じ扱い）。
  range.setNumberFormat("@");
  range.setValues(values);
  range.setBackgrounds(backgrounds);
  range.setFontWeights(fontWeights);
  range.setFontSizes(fontSizes);
  range.setFontColors(fontColors);
  range.setHorizontalAlignments(hAligns);
  range.setVerticalAlignments(vAligns);
  range.setWraps(wraps);
  // 罫線は対象セルへ薄い実線（スペース版の thin / #BFBFBF と同じ）。
  // 連続範囲への一括適用ではなくセル単位だが、シート規模は学校単位で
  // 収まる範囲であり、旧IO.gsもセル単位の書式設定を行っていた。
  borderCells.forEach(function (pos) {
    sheet
      .getRange(pos[0], pos[1])
      .setBorder(true, true, true, true, false, false, "#bfbfbf",
        SpreadsheetApp.BorderStyle.SOLID);
  });
  patternCells.forEach(function (pos) {
    sheet
      .getRange(pos[0], pos[1])
      .setBorder(true, true, true, true, false, false, "#334155",
        SpreadsheetApp.BorderStyle.SOLID_MEDIUM);
  });
  model.merges.forEach(function (merge) {
    if (merge.numRows > 1 || merge.numCols > 1) {
      sheet
        .getRange(merge.row, merge.col, merge.numRows, merge.numCols)
        .merge();
    }
  });
  model.colWidths.forEach(function (px, col) {
    sheet.setColumnWidth(col, px);
  });
  model.rowHeights.forEach(function (h, row) {
    sheet.setRowHeight(row, h);
  });
  if (model.frozenRows > 0) sheet.setFrozenRows(model.frozenRows);
  if (model.frozenCols > 0) sheet.setFrozenColumns(model.frozenCols);
}

function ttCreateSpreadsheetFromSheets_(sheets, name, folderId) {
  var ss = SpreadsheetApp.create(name);
  var defaultSheet = ss.getSheets()[0];
  sheets.forEach(function (model) {
    var sheet = ss.insertSheet(model.name);
    ttRenderSheetModel_(sheet, model);
  });
  if (sheets.length > 0) ss.deleteSheet(defaultSheet);
  SpreadsheetApp.flush();
  if (folderId) {
    try {
      DriveApp.getFileById(ss.getId()).moveTo(DriveApp.getFolderById(folderId));
    } catch (e) {
      // フォルダへ移せなくても書き出し自体は成立させる（旧IO.gsと同じ）。
      console.log("Folder access error, keeping in root: " + e);
    }
  }
  return ss;
}

// ---------------------------------------------------------------------------
// 書き出し（印刷用Excel＋スプレッドシート）
// ---------------------------------------------------------------------------
function ttHandleExport_(schedule, state, options) {
  var sheets = __TT.buildExportSheets(schedule || {}, state || {}, options || {});
  if (!sheets || sheets.length === 0) {
    return { success: false, message: "出力するシートが選択されていません。" };
  }
  var timestamp = Utilities.formatDate(new Date(), "Asia/Tokyo", "yyyyMMdd_HHmm");
  var fileName = "印刷用時間割_" + timestamp + ".xlsx";
  var ss = ttCreateSpreadsheetFromSheets_(
    sheets,
    "印刷用時間割_" + timestamp,
    options && options.folderId
  );
  var xlsxBlob = DriveApp.getFileById(ss.getId()).getAs(TT_XLSX_MIME);
  return {
    success: true,
    fileName: fileName,
    base64: Utilities.base64Encode(xlsxBlob.getBytes()),
    spreadsheetUrl: ss.getUrl(),
  };
}

// ---------------------------------------------------------------------------
// 読み込み（xlsxアップロード／スプレッドシートURL）
// ---------------------------------------------------------------------------
function ttReadClassSheetValues_(ss) {
  var sheet = ss.getSheetByName("全体(クラス)");
  if (!sheet) return null;
  return sheet.getDataRange().getDisplayValues();
}

function ttHandleImportFromXlsxBase64_(fileBase64, state) {
  var blob = Utilities.newBlob(
    Utilities.base64Decode(fileBase64),
    TT_XLSX_MIME,
    "smart-timetable-import.xlsx"
  );
  var tempId = null;
  try {
    // Drive API（高度なサービス）で xlsx → スプレッドシートへ変換する。
    var created = Drive.Files.create(
      { name: "smart-timetable-import-temp", mimeType: TT_SHEETS_MIME },
      blob
    );
    tempId = created.id;
    var ss = SpreadsheetApp.openById(tempId);
    var values = ttReadClassSheetValues_(ss);
    return __TT.handleImportFromValues(values, state || {});
  } finally {
    if (tempId) {
      try {
        DriveApp.getFileById(tempId).setTrashed(true);
      } catch (e) {
        console.log("Temp import file cleanup failed: " + e);
      }
    }
  }
}

function ttHandleImportFromSpreadsheetUrl_(url, state) {
  var idMatch = String(url || "").match(/\/d\/([a-zA-Z0-9-_]+)/);
  if (!idMatch) {
    return {
      success: false,
      message: "無効なスプレッドシートURLです。URLを確認してください。",
    };
  }
  var ss = SpreadsheetApp.openById(idMatch[1]);
  var values = ttReadClassSheetValues_(ss);
  return __TT.handleImportFromValues(values, state || {});
}
