// Copyright (c) Argento Computing Inc. All rights reserved. See LICENSE.

/**
 * The run folder, `<name>.exam/`. Two BitGraphs and what lies between them,
 * each unit a directory in the shape the bitgraph.ing drop zone reads (the
 * artifact beside its proof.json):
 *
 *   request/   request.json (BitGraph A's bytes: exam-request/1, naming the bank by digest), proof.json (A)
 *   bank/      bank.json, generator.tar (the source its digest covers)
 *   paper/     paper.json: exam-paper/2, derived from A's nonce and the bank; not bound itself (anyone re-derives it)
 *   answers/   answers.json (BitGraph B's bytes: names the paper's digest and A's proof hash), proof.json (B),
 *              base-ceiling/ceiling.json when written
 *   raw/       q01.json … one file per question, digests named in answers.json
 *   README.txt the claim boundary
 *
 * base-ceiling/ceiling.json is B's Base ceiling (bitgraph-ceiling/1, the file
 * the proof page downloads): the Base block whose transaction carries the
 * record. B is bound with `ceiling: true`, so the host queues it for Base; it is
 * written a little after the bind, and `exam export` again adds it.
 *
 * Folders made before 2026-10-18 are the fused form: paper/ holds
 * new-file/paper.fused.json and the paper's own proof.json, and each unit's
 * floor evidence sits beside its proof (base-floor/ or ethereum-anchors/).
 * They verify as they did; nothing new is written in that form.
 */
import { statSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

export const FOLDER_SUFFIX = ".exam";
export const ANCHOR_DIR = "ethereum-anchors";
export const BASE_FLOOR_DIR = "base-floor";
export const FLOOR_HEADER_FILE = "floor-header.json";
export const CEILING_DIR = "base-ceiling";
export const CEILING_FILE = "ceiling.json";

const isDir = (p: string): boolean => { try { return statSync(p).isDirectory(); } catch { return false; } };

export const paths = {
  /** `<name>.exam`, or the path itself when it names a directory that already exists (a fixture, a folder someone was handed). */
  root: (name: string): string => (name.endsWith(FOLDER_SUFFIX) || isDir(name) ? resolve(name) : resolve(`${name}${FOLDER_SUFFIX}`)),
  readme: (root: string) => join(root, "README.txt"),
  report: (root: string) => join(root, "report.html"),
  verdict: (root: string) => join(root, "verdict.json"),
  request: {
    dir: (root: string) => join(root, "request"),
    json: (root: string) => join(root, "request", "request.json"),
    proof: (root: string) => join(root, "request", "proof.json"),
    ceiling: (root: string) => join(root, "request", CEILING_DIR, CEILING_FILE),
  },
  bank: {
    dir: (root: string) => join(root, "bank"),
    json: (root: string) => join(root, "bank", "bank.json"),
    tar: (root: string) => join(root, "bank", "generator.tar"),
    proof: (root: string) => join(root, "bank", "proof.json"),
    anchors: (root: string) => join(root, "bank", ANCHOR_DIR),
    baseFloor: (root: string) => join(root, "bank", BASE_FLOOR_DIR),
    ceiling: (root: string) => join(root, "bank", CEILING_DIR, CEILING_FILE),
  },
  paper: {
    dir: (root: string) => join(root, "paper"),
    json: (root: string) => join(root, "paper", "paper.json"),
    fused: (root: string) => join(root, "paper", "new-file", "paper.fused.json"),
    proof: (root: string) => join(root, "paper", "proof.json"),
    anchors: (root: string) => join(root, "paper", ANCHOR_DIR),
    baseFloor: (root: string) => join(root, "paper", BASE_FLOOR_DIR),
    ceiling: (root: string) => join(root, "paper", CEILING_DIR, CEILING_FILE),
  },
  answers: {
    dir: (root: string) => join(root, "answers"),
    json: (root: string) => join(root, "answers", "answers.json"),
    proof: (root: string) => join(root, "answers", "proof.json"),
    anchors: (root: string) => join(root, "answers", ANCHOR_DIR),
    baseFloor: (root: string) => join(root, "answers", BASE_FLOOR_DIR),
    ceiling: (root: string) => join(root, "answers", CEILING_DIR, CEILING_FILE),
  },
  raw: {
    dir: (root: string) => join(root, "raw"),
    file: (root: string, id: number) => join(root, "raw", `q${String(id).padStart(2, "0")}.json`),
  },
} as const;

export async function writeBytes(path: string, bytes: Uint8Array | string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes);
}

export async function writeJson(path: string, value: unknown): Promise<void> {
  await writeBytes(path, `${JSON.stringify(value, null, 2)}\n`);
}

export async function readBytes(path: string): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await readFile(path));
  } catch {
    return null;
  }
}

export async function readJson<T = unknown>(path: string): Promise<T | null> {
  const bytes = await readBytes(path);
  if (bytes === null) return null;
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
  } catch {
    return null;
  }
}

export async function remove(path: string): Promise<void> {
  await rm(path, { force: true, recursive: true });
}
