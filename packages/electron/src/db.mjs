import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
/**
 * 桌面端持久层：sql.js（SQLite WASM）+ 单文件落盘。
 *
 * 为什么用 sql.js 而不是 better-sqlite3：本项目不引入需要本机编译的原生模块，pnpm 安装不需要 build toolchain， 打包也只带一个 wasm
 * 文件；数据量（一个班级几十人、几轮历史）用「读入内存、写入时整体导出」完全够用。
 *
 * 表结构与 DESIGN.md 的 SQLite 设计一致：classes / students / student_constraints / seating_sessions。
 * 所有写操作后立刻把内存库导出覆盖到磁盘，避免掉电丢数据。
 */
import { createRequire } from "node:module";
import path from "node:path";

import initSqlJs from "sql.js";

const require = createRequire(import.meta.url);

const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS classes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  luck_upper_limit INTEGER NOT NULL,
  luck_lower_limit INTEGER NOT NULL,
  rows INTEGER NOT NULL,
  cols INTEGER NOT NULL,
  podium_position TEXT NOT NULL DEFAULT 'top',
  seats_json TEXT NOT NULL,
  constrained_skip_accum INTEGER NOT NULL DEFAULT 0,
  current_round INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS students (
  id TEXT PRIMARY KEY,
  class_id TEXT NOT NULL,
  student_no TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  gender TEXT NOT NULL DEFAULT '',
  extra_json TEXT NOT NULL DEFAULT '{}',
  cumulative_score REAL NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS students_class ON students(class_id);

CREATE TABLE IF NOT EXISTS student_constraints (
  id TEXT PRIMARY KEY,
  class_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL DEFAULT 'range',
  fixed_seat_id TEXT,
  row_min INTEGER,
  row_max INTEGER,
  col_min INTEGER,
  col_max INTEGER,
  score_min INTEGER,
  score_max INTEGER,
  ignore_score_in_cum INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS constraints_class ON student_constraints(class_id);

CREATE TABLE IF NOT EXISTS seating_sessions (
  id TEXT PRIMARY KEY,
  class_id TEXT NOT NULL,
  round_index INTEGER NOT NULL,
  timestamp_ms INTEGER NOT NULL,
  authority_time_iso TEXT,
  config_snapshot_json TEXT NOT NULL,
  result_json TEXT NOT NULL,
  proof_hash TEXT,
  proof_signature TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_class ON seating_sessions(class_id, round_index DESC);
`;

/**
 * 定位 sql.js 的 wasm。打包进 asar 后 `require.resolve` 依然可用，Electron 的 fs 能直接读 asar 内文件。 读不到返回 null，调用方退回
 * locateFile（sql.js 自己用 fs 读）。
 *
 * @returns {Buffer | null}
 */
function loadWasmBinary() {
  try {
    return readFileSync(require.resolve("sql.js/dist/sql-wasm.wasm"));
  } catch {
    return null;
  }
}

/** @returns {any} SQL 语句结果行数组 */
function queryAll(db, sql, parameters = []) {
  const statement = db.prepare(sql);

  try {
    statement.bind(parameters);
    const rows = [];

    while (statement.step()) rows.push(statement.getAsObject());

    return rows;
  } finally {
    statement.free();
  }
}

/** @returns {Record<string, unknown> | null} */
function queryOne(db, sql, parameters = []) {
  return queryAll(db, sql, parameters)[0] ?? null;
}

/**
 * 打开（或新建）一个班级数据库。
 *
 * @param {{ filePath?: string | null }} [options] - 传 null 用纯内存库（测试用）
 */
export async function openClassDatabase(options = {}) {
  const filePath = options.filePath ?? null;
  const wasmBinary = loadWasmBinary();
  const SQL = await initSqlJs(
    wasmBinary
      ? { wasmBinary }
      : { locateFile: () => require.resolve("sql.js/dist/sql-wasm.wasm") },
  );

  const initial =
    filePath && existsSync(filePath) ? new Uint8Array(readFileSync(filePath)) : undefined;
  const db = initial ? new SQL.Database(initial) : new SQL.Database();

  db.run(SCHEMA);

  /** 写盘用：先写临时文件再 rename，避免写一半掉电把库写坏 */
  function persist() {
    if (!filePath) return;

    mkdirSync(path.dirname(filePath), { recursive: true });

    const temporary = `${filePath}.tmp`;
    writeFileSync(temporary, db.export());
    renameSync(temporary, filePath);
  }

  /** @returns {{ id: string; name: string; updatedAt: string }[]} */
  function listClasses() {
    return /** @type {any[]} */ (
      queryAll(db, "SELECT id, name, updated_at AS updatedAt FROM classes ORDER BY updated_at DESC")
    );
  }

  /** @param {string} id */
  function loadClass(id) {
    const row = queryOne(db, "SELECT * FROM classes WHERE id = ?", [id]);
    if (!row) return null;

    const students = /** @type {any[]} */ (
      queryAll(db, "SELECT * FROM students WHERE class_id = ?", [id])
    );
    const constraints = /** @type {any[]} */ (
      queryAll(db, "SELECT * FROM student_constraints WHERE class_id = ?", [id])
    );

    return {
      config: {
        id: row.id,
        name: row.name,
        luckUpperLimit: row.luck_upper_limit,
        luckLowerLimit: row.luck_lower_limit,
        rows: row.rows,
        cols: row.cols,
        podium: row.podium_position,
        constrainedStudentsSkipAccumulation: Boolean(row.constrained_skip_accum),
        currentRound: row.current_round,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      },
      board: JSON.parse(/** @type {string} */ (row.seats_json)),
      students: students.map((student) => ({
        id: student.id,
        studentNo: student.student_no,
        name: student.name,
        gender: student.gender,
        note: JSON.parse(student.extra_json || "{}").note ?? "",
        cumulativeScore: student.cumulative_score,
        isActive: Boolean(student.is_active),
      })),
      constraints: constraints.map((constraint) => ({
        studentId: constraint.student_id,
        reason: constraint.reason,
        mode: constraint.mode,
        fixedSeatId: constraint.fixed_seat_id ?? undefined,
        rowMin: constraint.row_min ?? undefined,
        rowMax: constraint.row_max ?? undefined,
        colMin: constraint.col_min ?? undefined,
        colMax: constraint.col_max ?? undefined,
        scoreMin: constraint.score_min ?? undefined,
        scoreMax: constraint.score_max ?? undefined,
        ignoreScoreInCum: Boolean(constraint.ignore_score_in_cum),
      })),
    };
  }

  /**
   * 整班覆盖式写入（调用方负责事务）：班级行 upsert，学生与限制全量重建。 一个班几十条记录，事务里全删全插比逐条 diff 简单，也不会留下孤儿数据。
   *
   * @param {any} state
   */
  function writeClassRows(state) {
    const { config, board, students, constraints } = state;

    db.run(
      `INSERT INTO classes (
        id, name, luck_upper_limit, luck_lower_limit, rows, cols,
        podium_position, seats_json, constrained_skip_accum, current_round, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        luck_upper_limit = excluded.luck_upper_limit,
        luck_lower_limit = excluded.luck_lower_limit,
        rows = excluded.rows,
        cols = excluded.cols,
        podium_position = excluded.podium_position,
        seats_json = excluded.seats_json,
        constrained_skip_accum = excluded.constrained_skip_accum,
        current_round = excluded.current_round,
        updated_at = excluded.updated_at`,
      [
        config.id,
        config.name,
        config.luckUpperLimit,
        config.luckLowerLimit,
        config.rows,
        config.cols,
        board.podium,
        JSON.stringify(board),
        config.constrainedStudentsSkipAccumulation ? 1 : 0,
        config.currentRound,
        config.createdAt,
        config.updatedAt,
      ],
    );

    db.run("DELETE FROM students WHERE class_id = ?", [config.id]);
    db.run("DELETE FROM student_constraints WHERE class_id = ?", [config.id]);

    for (const student of students) {
      db.run(
        `INSERT INTO students
          (id, class_id, student_no, name, gender, extra_json, cumulative_score, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          student.id,
          config.id,
          student.studentNo ?? "",
          student.name,
          student.gender ?? "",
          JSON.stringify({ note: student.note ?? "" }),
          student.cumulativeScore,
          student.isActive ? 1 : 0,
        ],
      );
    }

    for (const constraint of constraints) {
      db.run(
        `INSERT INTO student_constraints
          (id, class_id, student_id, reason, mode, fixed_seat_id, row_min, row_max, col_min, col_max,
           score_min, score_max, ignore_score_in_cum)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          `${config.id}:${constraint.studentId}`,
          config.id,
          constraint.studentId,
          constraint.reason ?? "",
          constraint.mode ?? "range",
          constraint.fixedSeatId ?? null,
          constraint.rowMin ?? null,
          constraint.rowMax ?? null,
          constraint.colMin ?? null,
          constraint.colMax ?? null,
          constraint.scoreMin ?? null,
          constraint.scoreMax ?? null,
          constraint.ignoreScoreInCum ? 1 : 0,
        ],
      );
    }
  }

  function runInTransaction(work) {
    db.run("BEGIN");

    try {
      work();
      db.run("COMMIT");
    } catch (error) {
      db.run("ROLLBACK");
      throw error;
    }

    persist();
  }

  /** @param {any} state */
  function saveClass(state) {
    runInTransaction(() => {
      writeClassRows(state);
    });
  }

  /**
   * 数据包导入：整班替换 + 清空旧历史 + 写入可选上一轮，全程一个事务。 导入失败时数据库保持导入前状态（不会出现「历史已删、班级没换成」）。
   *
   * @param {any} state
   * @param {any | null} session
   */
  function replaceClass(state, session) {
    runInTransaction(() => {
      db.run("DELETE FROM seating_sessions WHERE class_id = ?", [state.config.id]);
      writeClassRows(state);

      if (session) writeSessionRow(session);
    });
  }

  /**
   * 确认排座：班级结算状态 + 本轮历史一起落盘。
   *
   * @param {any} state
   * @param {any} session
   */
  function commitPlan(state, session) {
    runInTransaction(() => {
      writeClassRows(state);
      writeSessionRow(session);
    });
  }

  /**
   * 撤销最近一轮：删除历史 + 回滚累计分一起落盘。
   *
   * @param {any} state
   * @param {string} sessionId
   */
  function commitUndo(state, sessionId) {
    runInTransaction(() => {
      // 带上 class_id 条件：避免误删其他班级恰好同 id 的历史（防御性，正常 id 全局唯一）
      db.run("DELETE FROM seating_sessions WHERE id = ? AND class_id = ?", [
        sessionId,
        state.config.id,
      ]);
      writeClassRows(state);
    });
  }

  /** @param {string} id */
  function deleteClass(id) {
    db.run("BEGIN");

    try {
      db.run("DELETE FROM students WHERE class_id = ?", [id]);
      db.run("DELETE FROM student_constraints WHERE class_id = ?", [id]);
      db.run("DELETE FROM seating_sessions WHERE class_id = ?", [id]);
      db.run("DELETE FROM classes WHERE id = ?", [id]);
      db.run("COMMIT");
    } catch (error) {
      db.run("ROLLBACK");
      throw error;
    }

    persist();
  }

  /**
   * @param {string} classId
   * @returns {any[]}
   */
  function listSessions(classId) {
    return /** @type {any[]} */ (
      queryAll(
        db,
        `SELECT id, class_id AS classId, round_index AS round, created_at AS createdAt,
                config_snapshot_json, result_json
         FROM seating_sessions WHERE class_id = ? ORDER BY round_index DESC`,
        [classId],
      )
    ).map((row) => {
      const { plan, credential } = JSON.parse(row.result_json);

      const snapshot = JSON.parse(row.config_snapshot_json);

      return {
        id: row.id,
        classId: row.classId,
        round: row.round,
        createdAt: row.createdAt,
        plan,
        credential,
        // 旧版本只存了 ClassConfig；缺棋盘/名单时按「无快照」处理，UI 会提示不能重导出
        snapshot:
          snapshot && typeof snapshot === "object" && snapshot.board && snapshot.students
            ? snapshot
            : null,
      };
    });
  }

  /** @param {any} session */
  function writeSessionRow(session) {
    db.run(
      `INSERT INTO seating_sessions
        (id, class_id, round_index, timestamp_ms, authority_time_iso, config_snapshot_json,
         result_json, proof_hash, proof_signature, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         round_index = excluded.round_index,
         timestamp_ms = excluded.timestamp_ms,
         authority_time_iso = excluded.authority_time_iso,
         config_snapshot_json = excluded.config_snapshot_json,
         result_json = excluded.result_json,
         proof_hash = excluded.proof_hash,
         proof_signature = excluded.proof_signature,
         created_at = excluded.created_at`,
      [
        session.id,
        session.classId,
        session.round,
        Date.parse(session.plan.generatedAt),
        session.credential.authorityTimeIso,
        JSON.stringify(session.snapshot ?? null),
        JSON.stringify({ plan: session.plan, credential: session.credential }),
        session.credential.proofHash,
        session.credential.signature,
        session.createdAt,
      ],
    );
  }

  /** @param {any} session */
  function saveSession(session) {
    writeSessionRow(session);
    persist();
  }

  /** @param {string} id */
  function deleteSession(id) {
    db.run("DELETE FROM seating_sessions WHERE id = ?", [id]);
    persist();
  }

  function close() {
    db.close();
  }

  return {
    listClasses,
    loadClass,
    saveClass,
    deleteClass,
    listSessions,
    saveSession,
    deleteSession,
    replaceClass,
    commitPlan,
    commitUndo,
    close,
  };
}
