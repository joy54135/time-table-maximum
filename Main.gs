/**
 * 時間割NAVI Ver 17.20.0 (GAS版) — 通信エンドポイント管理
 *
 * スペース版 17.19.8（生成エンジン改善・アップデート履歴まで）の変更を
 * 反映し、両版を 17.20.0 に統一した版（候補）。ドライブ上に自動保存ファイルと引き継ぎ保存を
 * 置き、普段遣いは自動保存へ自動で保存され、どの端末から同じURLを
 * 開いても続きからできる。残しておきたいところは引き継ぎ保存へ
 * メモつきで残す。17.18.0までの内容（テーマ設定、俯瞰のコマの角ばった形
 * とステップ6のスクロール軽量化、入れ替え支援のシート化、駒のステータスの
 * 「閉じる」と駒の削除の確認、メモつきバージョン履歴、学年ごとの担当表、
 * 施設の使用量チェック、作成前点検、保存の入口の整理）を含む。
 * 一覧画面の縦スクロール修正、スマホでも全クラス一覧・俯瞰モードの表示、
 * 横画面への追随（orientationchange・safe-area・横画面レイアウト）を含む。
 * a11y改善（ピンチ拡大許可、モーダルのフォーカス管理、
 * ダッシュボードのコマのキーボード選択と読み上げ名）を含む。
 * サーバー入口（生成・書き出し・読み込み）の形は従来どおりで、
 * 生成・検証は Engine.gs 内の単一ソースが担う。
 * 画面・操作・文言・保存データ形式はスペース版と同一で、
 * localStorageキー tt_v17_4_0_* も共通（端末データ互換）。
 *
 * 入口は2つあるが、どちらも apiDispatch() を通る:
 *   - google.script.run.apiDispatch(payload) … HtmlService画面から
 *   - doPost(JSON) … 旧版互換の外部POST
 * 入口検証（点検項目4）は Engine.gs 内の validate*Input() で行い、
 * 不正入力は理由付きで {success:false, message} を返して止める。
 */

function doGet(e) {
  return HtmlService.createTemplateFromFile("Index")
    .evaluate()
    .setTitle("時間割NAVI")
    .addMetaTag(
      "viewport",
      "width=device-width, initial-scale=1.0, viewport-fit=cover"
    );
}

// 分割されたHTML/JS/CSSファイルをメイン画面(Index)に合体させるための必須関数
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

function doOptions(e) {
  return ContentService.createTextOutput("OK").setMimeType(
    ContentService.MimeType.TEXT
  );
}

function doPost(e) {
  var result;
  try {
    if (!e || !e.postData || !e.postData.contents) {
      result = { success: false, message: "No data received." };
    } else {
      result = apiDispatch(JSON.parse(e.postData.contents));
    }
  } catch (error) {
    result = { success: false, message: "GAS Error: " + error.toString() };
  }
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(
    ContentService.MimeType.JSON
  );
}

// google.script.run へ返す値から undefined 等を落とし、素のJSON値だけにする。
function ttJsonSafe_(value) {
  return JSON.parse(JSON.stringify(value === undefined ? null : value));
}

// __TT のドライブ系バリデータ（validation.ts の追加分）を呼ぶ。
// 未反映（17.19.0 反映前）のときはその旨の理由を返す。
// 正常なら null、不正なら理由の文字列を返す（バリデータと同じ形）。
function ttDriveValidator_(name, value) {
  if (typeof __TT === "undefined" || !__TT || typeof __TT[name] !== "function") {
    return "ドライブ同期の検証関数が未反映です。17.19.0への反映後に使えます。";
  }
  return __TT[name](value);
}

function apiDispatch(payload) {
  try {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return { success: false, message: "入力データの形式が不正です" };
    }

    if (payload.action === "generate") {
      var invalidGenerate = __TT.validateGenerateInput({
        state: payload.state,
        currentSchedule: payload.currentSchedule,
        unassigned: payload.unassigned,
        mode: payload.mode,
      });
      if (invalidGenerate) {
        return {
          success: false,
          schedule: null,
          unassigned: null,
          isComplete: false,
          reportDetails: {},
          fatalError: false,
          scoreCard: null,
          message: "入力データを確認してください: " + invalidGenerate,
        };
      }
      // 単位2c: 部分再生成の範囲（表示中パターンのみ／全パターン）と
      // 表示中パターン。検証はスペース版 actions.ts と同じ許容範囲に絞る。
      var partialScope =
        payload.partialScope === "current" || payload.partialScope === "all"
          ? payload.partialScope
          : undefined;
      var activePatternId =
        typeof payload.activePatternId === "string" &&
        payload.activePatternId.length <= 64
          ? payload.activePatternId
          : undefined;
      var result = __TT.generateSchedule(
        payload.state,
        payload.currentSchedule || null,
        payload.unassigned || null,
        {
          mode: payload.mode,
          partialScope: partialScope,
          activePatternId: activePatternId,
        }
      );
      return ttJsonSafe_({
        success: true,
        schedule: result.schedule,
        unassigned: result.unassigned,
        isComplete: result.isComplete,
        reportDetails: result.reportDetails,
        fatalError: result.fatalError,
        scoreCard: result.scoreCard,
        partialStage: result.partialStage,
        partialStatus: result.partialStatus,
        beforeUnassignedCount: result.beforeUnassignedCount,
        beforeViolationCount: result.beforeViolationCount,
        movedLessonCount: result.movedLessonCount,
        placedFromTrayCount: result.placedFromTrayCount,
        movedManualCount: result.movedManualCount,
        movedManualIds: result.movedManualIds,
        violationCount: result.violationCount,
        pinnedCount: result.pinnedCount,
        pinnedKeptCount: result.pinnedKeptCount,
        pinnedDroppedCount: result.pinnedDroppedCount,
      });
    }

    if (payload.action === "export") {
      var invalidExport = __TT.validateExportInput({
        state: payload.state,
        schedule: payload.schedule,
        options: payload.options,
      });
      if (invalidExport) {
        return {
          success: false,
          message: "入力データを確認してください: " + invalidExport,
        };
      }
      return ttJsonSafe_(
        ttHandleExport_(payload.schedule, payload.state, payload.options || {})
      );
    }

    if (payload.action === "importFromSS") {
      // 旧形式: スプレッドシートURL指定（doPost経由の旧クライアント互換）。
      if (payload.spreadsheetUrl && !payload.fileBase64) {
        var invalidState = __TT.validateImportInput({
          state: payload.state,
          fileBase64: "AAAA", // URL形式ではファイル検証を除くため最小値を渡す
        });
        if (invalidState) {
          return {
            success: false,
            message: "入力データを確認してください: " + invalidState,
          };
        }
        return ttJsonSafe_(
          ttHandleImportFromSpreadsheetUrl_(payload.spreadsheetUrl, payload.state)
        );
      }
      var invalidImport = __TT.validateImportInput({
        state: payload.state,
        fileBase64: payload.fileBase64,
      });
      if (invalidImport) {
        return {
          success: false,
          message: "入力データを確認してください: " + invalidImport,
        };
      }
      return ttJsonSafe_(
        ttHandleImportFromXlsxBase64_(payload.fileBase64, payload.state)
      );
    }

    // --- ドライブ自動保存（17.18.1・案A）--------------------------------
    // 入力検証は __TT.validateDriveEnvelope / validateDriveSnapshotName /
    // validateDriveMemo を使う。不正入力は理由付きで {success:false, message}
    // を返す（既存の流儀）。Drive I/O 自体は DriveSync.gs が担う。
    if (payload.action === "driveLoad") {
      return ttJsonSafe_(ttDriveLoad_());
    }

    if (payload.action === "driveSave") {
      var invalidEnvelope = ttDriveValidator_("validateDriveEnvelope", payload.envelope);
      if (invalidEnvelope) {
        return {
          success: false,
          message: "入力データを確認してください: " + invalidEnvelope,
        };
      }
      if (
        payload.baseUpdatedAt !== null &&
        payload.baseUpdatedAt !== undefined &&
        typeof payload.baseUpdatedAt !== "string"
      ) {
        return {
          success: false,
          message: "入力データを確認してください: baseUpdatedAt は文字列または null です",
        };
      }
      return ttJsonSafe_(
        ttDriveSave_(
          payload.envelope,
          payload.baseUpdatedAt === undefined ? null : payload.baseUpdatedAt,
          payload.force === true
        )
      );
    }

    if (payload.action === "driveSaveSnapshot") {
      var invalidSnapshotEnvelope = ttDriveValidator_("validateDriveEnvelope", payload.envelope);
      if (invalidSnapshotEnvelope) {
        return {
          success: false,
          message: "入力データを確認してください: " + invalidSnapshotEnvelope,
        };
      }
      var invalidMemo = ttDriveValidator_("validateDriveMemo", payload.memo);
      if (invalidMemo) {
        return {
          success: false,
          message: "入力データを確認してください: " + invalidMemo,
        };
      }
      return ttJsonSafe_(ttDriveSaveSnapshot_(payload.envelope, payload.memo));
    }

    if (payload.action === "driveListSnapshots") {
      return ttJsonSafe_(ttDriveListSnapshots_());
    }

    if (payload.action === "driveLoadSnapshot") {
      var invalidLoadName = ttDriveValidator_("validateDriveSnapshotName", payload.fileName);
      if (invalidLoadName) {
        return {
          success: false,
          message: "入力データを確認してください: " + invalidLoadName,
        };
      }
      return ttJsonSafe_(ttDriveLoadSnapshot_(payload.fileName));
    }

    if (payload.action === "driveDeleteSnapshot") {
      var invalidDeleteName = ttDriveValidator_("validateDriveSnapshotName", payload.fileName);
      if (invalidDeleteName) {
        return {
          success: false,
          message: "入力データを確認してください: " + invalidDeleteName,
        };
      }
      return ttJsonSafe_(ttDriveDeleteSnapshot_(payload.fileName));
    }

    return { success: false, message: "Invalid action" };
  } catch (error) {
    return {
      success: false,
      message: "サーバー処理に失敗しました: " + (error && error.message ? error.message : String(error)),
    };
  }
}
