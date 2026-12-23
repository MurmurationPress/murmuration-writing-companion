import { deepEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import type {
  EditorialStore,
  PageEditorialNotes
} from "../src/editorial/EditorialNote";
import {
  EDITORIAL_PASS_GUIDANCE,
  EDITORIAL_PASS_OPTIONS,
  buildEditorialPassProjection,
  ensureEditorialPassFrontier,
  ensureEditorialPassHistory,
  getEditorialPassChecklist,
  getEditorialPassFrontier,
  setEditorialPassCompleted,
  setEditorialPassFrontier
} from "../src/editorial/EditorialPass";
import {
  moveEditorialPage,
  parsePortableEditorialStore,
  serializePortableEditorialStore
} from "../src/editorial/PortableEditorialStorage";

const CHAPTER_PATH = "PRIME Trilogy/PLURALITY/PART ONE/Domestic Distance.md";
const COMPLETE_AT = "2029-01-12T10:00:00.000Z";
const REOPEN_AT = "2029-01-13T11:00:00.000Z";

function page(): PageEditorialNotes {
  return {
    chapterNote: {
      body: "",
      created: COMPLETE_AT,
      updated: COMPLETE_AT
    },
    annotations: []
  };
}

test("creates the canonical ordered editorial progression", () => {
  const checklist = getEditorialPassChecklist(page());

  deepEqual(checklist.map((item) => item.key), [...EDITORIAL_PASS_OPTIONS]);
  deepEqual(
    checklist.map((item) => item.label),
    ["Draft", "Characters", "Senses", "Supporting", "Review", "Proof"]
  );
  equal(checklist.every((item) => !item.completed), true);
});

test("advances directly to a frontier and infers preceding passes", () => {
  const editorialPage = page();

  equal(
    setEditorialPassFrontier(
      editorialPage,
      "supporting",
      COMPLETE_AT,
      "event-supporting"
    ),
    true
  );

  const checklist = getEditorialPassChecklist(editorialPage);
  deepEqual(
    checklist.map((item) => [item.key, item.completed, item.inferred, item.frontier]),
    [
      ["draft", true, true, false],
      ["character", true, true, false],
      ["senses", true, true, false],
      ["supporting", true, false, true],
      ["review", false, false, false],
      ["proof", false, false, false]
    ]
  );
  equal(editorialPage.editorialPassHistory?.length, 1);
});

test("moves the frontier backwards without deleting history", () => {
  const editorialPage = page();
  setEditorialPassFrontier(
    editorialPage,
    "supporting",
    COMPLETE_AT,
    "event-supporting"
  );

  equal(
    setEditorialPassFrontier(
      editorialPage,
      "character",
      REOPEN_AT,
      "event-reopen"
    ),
    true
  );

  equal(getEditorialPassFrontier(editorialPage), "character");
  deepEqual(
    editorialPage.editorialPassHistory?.map((event) => {
      const value = event as { action?: unknown; pass?: unknown };
      return [value.action, value.pass];
    }),
    [
      ["completed", "supporting"],
      ["reopened", "supporting"]
    ]
  );
});

test("reopening a pass moves to its immediately preceding pass", () => {
  const editorialPage = page();
  setEditorialPassFrontier(
    editorialPage,
    "supporting",
    COMPLETE_AT,
    "event-supporting"
  );

  equal(
    setEditorialPassCompleted(
      editorialPage,
      "supporting",
      false,
      REOPEN_AT,
      "event-reopen"
    ),
    true
  );
  equal(getEditorialPassFrontier(editorialPage), "senses");
});

test("migrates legacy history to the furthest completed pass", () => {
  const editorialPage = page();
  editorialPage.editorialPassHistory = [
    { id: "draft", pass: "draft", action: "completed", at: COMPLETE_AT },
    { id: "style", pass: "style", action: "completed", at: COMPLETE_AT },
    { id: "continuity", pass: "continuity", action: "reopened", at: REOPEN_AT }
  ];

  deepEqual(ensureEditorialPassFrontier(editorialPage), {
    changed: true,
    frontier: "character",
    source: "history"
  });
  equal(getEditorialPassFrontier(editorialPage), "character");
});

test("seeds recognised frontmatter without inventing history", () => {
  const editorialPage = page();

  deepEqual(ensureEditorialPassFrontier(editorialPage, "Continuity"), {
    changed: true,
    frontier: "character",
    source: "frontmatter"
  });
  deepEqual(editorialPage.editorialPassHistory, undefined);
});

test("preserves malformed history while adding managed events", () => {
  const editorialPage = {
    ...page(),
    editorialPassHistory: { legacy: "retain me" }
  } as unknown as PageEditorialNotes;

  equal(ensureEditorialPassHistory(editorialPage), true);
  deepEqual(editorialPage.editorialPassHistory, [{ legacy: "retain me" }]);

  setEditorialPassFrontier(
    editorialPage,
    "proof",
    COMPLETE_AT,
    "event-proof"
  );
  deepEqual(editorialPage.editorialPassHistory?.[0], { legacy: "retain me" });
  equal(editorialPage.editorialPassHistory?.length, 2);
});

test("reports projection mismatches without silently rewriting Markdown", () => {
  const editorialPage = page();
  ensureEditorialPassFrontier(editorialPage, "supporting");

  equal(buildEditorialPassProjection(editorialPage, "supporting").status, "match");
  equal(buildEditorialPassProjection(editorialPage, "").status, "missing");
  equal(buildEditorialPassProjection(editorialPage, "review").status, "mismatch");
  equal(buildEditorialPassProjection(editorialPage, "line edit").status, "unknown");
});

test("round trips frontier and history through portable storage and chapter moves", () => {
  const editorialPage = page();
  setEditorialPassFrontier(
    editorialPage,
    "character",
    COMPLETE_AT,
    "event-character"
  );

  const store: EditorialStore = {
    pages: {
      [CHAPTER_PATH]: editorialPage
    }
  };
  const serialized = serializePortableEditorialStore(store);
  const parsed = parsePortableEditorialStore(serialized, COMPLETE_AT).store;

  equal(parsed.pages[CHAPTER_PATH].editorialPassFrontier, "character");
  equal(getEditorialPassFrontier(parsed.pages[CHAPTER_PATH]), "character");

  const movedPath = "PRIME Trilogy/PLURALITY/PART ONE/Renamed Distance.md";
  equal(moveEditorialPage(parsed, CHAPTER_PATH, movedPath), true);
  equal(getEditorialPassFrontier(parsed.pages[movedPath]), "character");
});

test("shows the six writing prompts in order", () => {
  deepEqual(EDITORIAL_PASS_OPTIONS.map(key => EDITORIAL_PASS_GUIDANCE[key]), [
    "Straw Man", "POV Profile & Relationships", "Senses and physicality",
    "Supporting links and notes and images", "PWA or external review", "Final checks"
  ]);
});

test("reads old frontiers and equivalent Markdown without rewriting either", () => {
  for (const [old, current] of Object.entries({
    draft: "draft", structure: "draft", character: "character", dialogue: "character",
    continuity: "character", style: "character", proof: "proof"
  })) {
    const scene = { ...page(), editorialPassFrontier: old };
    equal(getEditorialPassFrontier(scene), current);
    equal(buildEditorialPassProjection(scene, current).status, "match");
    equal(scene.editorialPassFrontier, old);
  }
});

test("distinguishes a legacy reopening from reopening the whole Characters pass", () => {
  const scene = page();
  const history = [
    { id: "s", pass: "style", action: "completed", at: COMPLETE_AT },
    { id: "c", pass: "character", action: "reopened", at: REOPEN_AT }
  ];
  scene.editorialPassHistory = [...history];
  equal(getEditorialPassFrontier(scene), "character");
  setEditorialPassCompleted(scene, "character", false, REOPEN_AT, "new");
  deepEqual(scene.editorialPassHistory.slice(0, 2), history);
  equal(getEditorialPassFrontier(scene), "draft");
  equal(getEditorialPassChecklist(scene)[1].historicallyCompleted, false);
});
