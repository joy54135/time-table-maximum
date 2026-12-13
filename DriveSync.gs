/**
 * 時間割NAVI Ver 17.18.1（ドライブ自動保存・案A）— ドライブ連携
 *
 * GAS版で、ドライブ上に2種類のJSONを置く。
 *   - 自動保存: フォルダ「時間割NAVI」直下の「時間割NAVI-自動保存.json」
 *     へ自動で保存する。どの端末から同じURLを開いても続きからできる。
 *   - 引き継ぎ保存: フォルダ「時間割NAVI／引き継ぎ保存」へ
 *     「YYYY-MM-DD HHmm メモ.json」（JST）として手動で保存する。
 * 上書きの前には、その日のバックアップがなければ現在の内容を
 * フォルダ「時間割NAVI／バックアップ」へ backup-YYYY-MM-DD.json
 * として残し、60日より古いバックアップをゴミ箱へ移す
 * （補教 Code.gs の dailyBackup と同じ形。トリガーは作らない）。
 *
 * 純粋ロジック（競合判定・ファイル名生成・解析、エンベロープ解析）は
 * Engine.gs 内の __TT.driveSync.*（server/src/engine/driveSync.ts の
 * バンドル）が担い、ここでは DriveApp / LockService / ScriptProperties
 * を使う GAS 専用の入出力だけを行う（IO.gs と同じ流儀）。
 * どの関数も、失敗は例外ではなく {success:false, message} を返す
 * （Main.gs の流儀）。Main.gs の apiDispatch から呼ばれる。
 *
 * 注意: このファイルは 17.18.1 で作った loose ファイルで、17.18.0 の zip
 * （jikanwari-navi-gas-17.18.0.zip）には含まれていなかった。
 * 17.19.0 反映で Engine.gs（__TT.driveSync / __TT.validateDrive* を含む
 * 再生成物）とあわせて zip（jikanwari-navi-gas-17.19.0.zip）へ入った。
 */

var TT_DRIVE_FOLDER_NAME = "時間割NAVI";
var TT_DRIVE_AUTO_FILE_NAME = "時間割NAVI-自動保存.json";
var TT_DRIVE_SNAPSHOT_FOLDER_NAME = "引き継ぎ保存";
var TT_DRIVE_BACKUP_FOLDER_NAME = "バックアップ";
var TT_DRIVE_FOLDER_PROP_KEY = "TT_DRIVE_FOLDER_ID";
var TT_DRIVE_BACKUP_KEEP_DAYS = 60;

// ---------------------------------------------------------------------------
// フォルダ・ファイルの解決
// ---------------------------------------------------------------------------

// __TT.driveSync が未反映のときは null を返す（古い Engine.gs で動かしたときの防御）。
// 呼び出し側は {success:false, message} を返して止める。
function ttDriveSync_() {
  if (typeof __TT !== "undefined" && __TT && __TT.driveSync) {
    return __TT.driveSync;
  }
  return null;
}

function ttDriveNotReadyMessage_() {
  return "ドライブ同期のサーバー機能が未反映です。17.19.0への反映後に使えます。";
}

// 保存先フォルダを返す。ScriptProperties のフォルダIDを読み、
// DriveApp.getFolderById で確認する。だめならルートで同名フォルダを
// 検索し、なければ作る。IDを ScriptProperties へ保存する。
function ttDriveFolder_() {
  var props = PropertiesService.getScriptProperties();
  var savedId = props.getProperty(TT_DRIVE_FOLDER_PROP_KEY);
  if (savedId) {
    try {
      var byId = DriveApp.getFolderById(savedId);
      if (byId) return byId;
    } catch (e) {
      // 保存済みIDが無効（削除・権限なし等）のときは名前で探し直す。
      console.log("TT drive folder id invalid, searching by name: " + e);
    }
  }
  var root = DriveApp.getRootFolder();
  var found = root.getFoldersByName(TT_DRIVE_FOLDER_NAME);
  var folder;
  if (found.hasNext()) {
    folder = found.next();
  } else {
    folder = root.createFolder(TT_DRIVE_FOLDER_NAME);
  }
  props.setProperty(TT_DRIVE_FOLDER_PROP_KEY, folder.getId());
  return folder;
}

// 親フォルダ内の子フォルダを返す。なければ作る。
function ttDriveSubFolder_(parent, name) {
  var found = parent.getFoldersByName(name);
  if (found.hasNext()) return found.next();
  return parent.createFolder(name);
}

// フォルダ内の自動保存ファイルを返す。同名が複数あれば最終更新が
// 新しいものを返す（補教 getDataFile_ と同じ）。なければ null。
function ttDriveAutoFile_(folder) {
  var it = folder.getFilesByName(TT_DRIVE_AUTO_FILE_NAME);
  var found = null;
  while (it.hasNext()) {
    var f = it.next();
    if (!found || f.getLastUpdated() > found.getLastUpdated()) {
      found = f;
    }
  }
  return found;
}

// 自動保存ファイルの生文字列を返す。ファイルが無い・空なら null。
// 内容が壊れている（JSONとして読めない）ときは {corrupt:true} を返す。
function ttDriveReadAutoRaw_() {
  var folder = ttDriveFolder_();
  var file = ttDriveAutoFile_(folder);
  if (!file) return null;
  var raw = file.getBlob().getDataAsString("UTF-8");
  if (!raw || !raw.trim()) return null;
  try {
    JSON.parse(raw);
  } catch (e) {
    return { corrupt: true };
  }
  return { raw: raw, file: file };
}

function ttDriveCorruptMessage_() {
  return "サーバーの自動保存ファイルが壊れています。上書きしません。";
}

// ---------------------------------------------------------------------------
// 自動保存の読み込み・保存
// ---------------------------------------------------------------------------

function ttDriveLoad_() {
  try {
    var driveSync = ttDriveSync_();
    if (!driveSync) {
      return { success: false, message: ttDriveNotReadyMessage_() };
    }
    var read = ttDriveReadAutoRaw_();
    if (!read) return { success: true, found: false, envelope: null };
    if (read.corrupt) {
      return { success: false, message: ttDriveCorruptMessage_() };
    }
    var envelope = driveSync.parseDriveEnvelope(JSON.parse(read.raw));
    if (!envelope) {
      return { success: false, message: ttDriveCorruptMessage_() };
    }
    return { success: true, found: true, envelope: envelope };
  } catch (error) {
    return {
      success: false,
      message: "ドライブからの読み込みに失敗しました: " + error.toString(),
    };
  }
}

function ttDriveSave_(envelope, baseUpdatedAt, force) {
  var driveSync = ttDriveSync_();
  if (!driveSync) {
    return { success: false, message: ttDriveNotReadyMessage_() };
  }
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var folder = ttDriveFolder_();
    var file = ttDriveAutoFile_(folder);
    var serverUpdatedAt = null;
    var serverDeviceId = null;
    if (file) {
      // 保存前に現在のファイルを読み、競合判定をする。内容が壊れて
      // いたら決して上書きしない。
      var raw = file.getBlob().getDataAsString("UTF-8");
      var current = null;
      try {
        current = driveSync.parseDriveEnvelope(JSON.parse(raw));
      } catch (e) {
        current = null;
      }
      if (!current) {
        return { success: false, message: ttDriveCorruptMessage_() };
      }
      serverUpdatedAt = current.meta.updatedAt;
      serverDeviceId = current.meta.deviceId;
      if (
        !force &&
        driveSync.checkDriveConflict(serverUpdatedAt, baseUpdatedAt)
      ) {
        return {
          success: true,
          conflict: true,
          serverUpdatedAt: serverUpdatedAt,
          serverDeviceId: serverDeviceId,
        };
      }
      // 上書きする前に、その日のバックアップがなければ現在の内容を残す。
      ttDriveBackupToday_(folder, raw);
      file.setContent(JSON.stringify(envelope));
    } else {
      // ファイルがないときは作る（baseUpdatedAt が null の初回も、
      // サーバー側でファイルが消えていた場合も、競合する相手がいない）。
      folder.createFile(
        TT_DRIVE_AUTO_FILE_NAME,
        JSON.stringify(envelope),
        "application/json"
      );
    }
    return {
      success: true,
      savedAt: new Date().toISOString(),
      serverUpdatedAt: envelope.meta.updatedAt,
      serverDeviceId: envelope.meta.deviceId,
    };
  } catch (error) {
    return {
      success: false,
      message: "ドライブへの保存に失敗しました: " + error.toString(),
    };
  } finally {
    lock.releaseLock();
  }
}

// その日のバックアップ（backup-YYYY-MM-DD.json）がなければ現在の内容を
// バックアップフォルダへ残し、60日より古いバックアップをゴミ箱へ移す
// （補教 dailyBackup と同じ形。トリガーは作らない）。
function ttDriveBackupToday_(folder, raw) {
  var backupFolder = ttDriveSubFolder_(folder, TT_DRIVE_BACKUP_FOLDER_NAME);
  var stamp = Utilities.formatDate(new Date(), "Asia/Tokyo", "yyyy-MM-dd");
  var name = "backup-" + stamp + ".json";
  var existing = backupFolder.getFilesByName(name);
  if (!existing.hasNext()) {
    backupFolder.createFile(name, raw, "application/json");
  }
  var cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - TT_DRIVE_BACKUP_KEEP_DAYS);
  var files = backupFolder.getFiles();
  while (files.hasNext()) {
    var file = files.next();
    var m = /^backup-(\d{4})-(\d{2})-(\d{2})\.json$/.exec(file.getName());
    if (!m) continue;
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (d < cutoff) file.setTrashed(true);
  }
}

// ---------------------------------------------------------------------------
// 引き継ぎ保存（スナップショット）
// ---------------------------------------------------------------------------

function ttDriveSnapshotFolder_() {
  return ttDriveSubFolder_(ttDriveFolder_(), TT_DRIVE_SNAPSHOT_FOLDER_NAME);
}

// 引き継ぎ保存フォルダ内でファイル名が完全一致するものを返す。
// なければ null。名前の検査は呼び出し側で行う。
function ttDriveSnapshotFile_(folder, fileName) {
  var it = folder.getFilesByName(fileName);
  return it.hasNext() ? it.next() : null;
}

function ttDriveSaveSnapshot_(envelope, memo) {
  try {
    var driveSync = ttDriveSync_();
    if (!driveSync) {
      return { success: false, message: ttDriveNotReadyMessage_() };
    }
    var folder = ttDriveSnapshotFolder_();
    var fileName = driveSync.buildSnapshotFileName(memo, new Date());
    folder.createFile(fileName, JSON.stringify(envelope), "application/json");
    return {
      success: true,
      fileName: fileName,
      savedAt: new Date().toISOString(),
    };
  } catch (error) {
    return {
      success: false,
      message: "引き継ぎ保存に失敗しました: " + error.toString(),
    };
  }
}

function ttDriveListSnapshots_() {
  try {
    var driveSync = ttDriveSync_();
    if (!driveSync) {
      return { success: false, message: ttDriveNotReadyMessage_() };
    }
    var folder = ttDriveSnapshotFolder_();
    var snapshots = [];
    var files = folder.getFiles();
    while (files.hasNext()) {
      var file = files.next();
      var parsed = driveSync.parseSnapshotFileName(file.getName());
      if (!parsed) continue;
      snapshots.push({
        fileName: file.getName(),
        memo: parsed.memo,
        updatedAt: file.getLastUpdated().toISOString(),
        size: file.getSize(),
      });
    }
    // 新しい順に並べる。
    snapshots.sort(function (a, b) {
      if (a.updatedAt < b.updatedAt) return 1;
      if (a.updatedAt > b.updatedAt) return -1;
      return 0;
    });
    return { success: true, snapshots: snapshots };
  } catch (error) {
    return {
      success: false,
      message: "引き継ぎ保存の一覧取得に失敗しました: " + error.toString(),
    };
  }
}

function ttDriveLoadSnapshot_(fileName) {
  try {
    var driveSync = ttDriveSync_();
    if (!driveSync) {
      return { success: false, message: ttDriveNotReadyMessage_() };
    }
    if (!driveSync.isValidSnapshotFileName(fileName)) {
      return { success: false, message: "引き継ぎ保存のファイル名が不正です" };
    }
    var file = ttDriveSnapshotFile_(ttDriveSnapshotFolder_(), fileName);
    if (!file) {
      return { success: false, message: "引き継ぎ保存が見つかりません" };
    }
    var envelope = driveSync.parseDriveEnvelope(
      JSON.parse(file.getBlob().getDataAsString("UTF-8"))
    );
    if (!envelope) {
      return {
        success: false,
        message: "引き継ぎ保存のファイルが壊れています",
      };
    }
    return { success: true, envelope: envelope };
  } catch (error) {
    return {
      success: false,
      message: "引き継ぎ保存の読み込みに失敗しました: " + error.toString(),
    };
  }
}

function ttDriveDeleteSnapshot_(fileName) {
  try {
    var driveSync = ttDriveSync_();
    if (!driveSync) {
      return { success: false, message: ttDriveNotReadyMessage_() };
    }
    if (!driveSync.isValidSnapshotFileName(fileName)) {
      return { success: false, message: "引き継ぎ保存のファイル名が不正です" };
    }
    var file = ttDriveSnapshotFile_(ttDriveSnapshotFolder_(), fileName);
    if (!file) {
      return { success: false, message: "引き継ぎ保存が見つかりません" };
    }
    file.setTrashed(true);
    return { success: true };
  } catch (error) {
    return {
      success: false,
      message: "引き継ぎ保存の削除に失敗しました: " + error.toString(),
    };
  }
}
