export interface DocTreeNodeInput {
  id: string;
  name: string;
  path: string;
  hpath: string;
  subFileCount?: number;
}

export interface DocTreeNode extends DocTreeNodeInput {
  parentId: string | null;
  depth: number;
  children: DocTreeNode[];
}

export type ParentPathResult =
  | { ok: true; hpath: string; segments: string[] }
  | { ok: false; error: string };

export type DocTitleResult =
  | { ok: true; title: string }
  | { ok: false; error: string };

export interface PathCreationPlan {
  valid: boolean;
  error?: string;
  normalizedParentHpath: string;
  normalizedTitle: string;
  fullHpath: string;
  parentStatus: "root" | "existing" | "ambiguous" | "auto_create";
  ambiguousCount: number;
  existingPrefix: string;
  missingSegments: string[];
  hasSameNameDoc: boolean;
}

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const MAX_DEPTH = 10;
const MAX_SEGMENT_LEN = 128;

/**
 * Normalizes and validates a SiYuan parent human-readable path (`hpath`).
 * Supports Windows backslashes (`\`), trims redundant edge spaces/trailing slashes,
 * and rejects traversal (`.` / `..`), empty inner segments, control chars, and excessive depth.
 */
export function normalizeParentHpath(raw: string): ParentPathResult {
  if (typeof raw !== "string") {
    return { ok: true, hpath: "/", segments: [] };
  }
  if (CONTROL_CHAR_RE.test(raw)) {
    return { ok: false, error: "目录路径不能包含换行符或非法控制字符" };
  }

  const unified = raw.trim().replace(/\\/g, "/");
  if (!unified || unified === "/") {
    return { ok: true, hpath: "/", segments: [] };
  }

  // Strip leading slash(es) and trailing slash(es) only when single/standard edge slashes;
  // reject obvious empty interior segments like "/a//b" or "/a/ /b".
  const stripped = unified.replace(/^\/+/, "").replace(/\/+$/, "");
  if (!stripped) {
    return { ok: true, hpath: "/", segments: [] };
  }

  const rawParts = stripped.split("/");
  const segments: string[] = [];

  for (const part of rawParts) {
    const seg = part.trim();
    if (!seg) {
      return { ok: false, error: "目录路径中存在空层级，请检查是否有多余的斜杠 /" };
    }
    if (seg === "." || seg === "..") {
      return { ok: false, error: '目录路径不能包含 "." 或 ".."' };
    }
    if (seg.length > MAX_SEGMENT_LEN) {
      return { ok: false, error: `单级目录名称过长（最多 ${MAX_SEGMENT_LEN} 字符）` };
    }
    segments.push(seg);
  }

  if (segments.length > MAX_DEPTH) {
    return { ok: false, error: `目录层级过深（最多支持 ${MAX_DEPTH} 级子目录）` };
  }

  return {
    ok: true,
    hpath: `/${segments.join("/")}`,
    segments,
  };
}

/**
 * Validates a SiYuan document title.
 * Explicitly disallows `/` and `\` inside the title so `createDocWithMd` never accidentally
 * splits a title into unwanted nested parent documents.
 */
export function validateDocTitle(raw: string, required: boolean): DocTitleResult {
  if (typeof raw !== "string") {
    return required ? { ok: false, error: "请填写新文档标题" } : { ok: true, title: "" };
  }
  if (CONTROL_CHAR_RE.test(raw)) {
    return { ok: false, error: "文档标题不能包含换行符或非法控制字符" };
  }
  const title = raw.trim();
  if (!title) {
    return required ? { ok: false, error: "请填写新文档标题" } : { ok: true, title: "" };
  }
  if (/[\\/]/.test(title)) {
    return {
      ok: false,
      error: "文档标题不能包含斜杠 / 或 \\，如需存放到多级子目录请填写在上方目录路径中",
    };
  }
  if (title === "." || title === "..") {
    return { ok: false, error: '文档标题不能为 "." 或 ".."' };
  }
  if (title.length > MAX_SEGMENT_LEN) {
    return { ok: false, error: `文档标题过长（最多 ${MAX_SEGMENT_LEN} 字符）` };
  }
  return { ok: true, title };
}

export function buildFullDocHpath(normalizedParentHpath: string, title: string): string {
  const cleanParent =
    !normalizedParentHpath || normalizedParentHpath === "/"
      ? ""
      : normalizedParentHpath.replace(/\/+$/, "");
  return title ? `${cleanParent}/${title}` : cleanParent || "/";
}

/**
 * Computes a live preview & validation plan for creating or targeting a SiYuan document path.
 */
export function planDocCreation(params: {
  parentHpathRaw: string;
  titleRaw: string;
  requireTitle: boolean;
  existingDocs: ReadonlyArray<{ id: string; hpath: string }>;
}): PathCreationPlan {
  const parentRes = normalizeParentHpath(params.parentHpathRaw);
  if (!parentRes.ok) {
    return {
      valid: false,
      error: parentRes.error,
      normalizedParentHpath: "/",
      normalizedTitle: "",
      fullHpath: "/",
      parentStatus: "root",
      ambiguousCount: 0,
      existingPrefix: "/",
      missingSegments: [],
      hasSameNameDoc: false,
    };
  }

  const titleRes = validateDocTitle(params.titleRaw, params.requireTitle);
  if (!titleRes.ok) {
    return {
      valid: false,
      error: titleRes.error,
      normalizedParentHpath: parentRes.hpath,
      normalizedTitle: "",
      fullHpath: parentRes.hpath,
      parentStatus: parentRes.segments.length === 0 ? "root" : "existing",
      ambiguousCount: 0,
      existingPrefix: "/",
      missingSegments: [],
      hasSameNameDoc: false,
    };
  }

  // Enforce total depth (parent segments + doc itself <= MAX_DEPTH + 1)
  if (titleRes.title && parentRes.segments.length >= MAX_DEPTH) {
    return {
      valid: false,
      error: `包含文档本身后目录层级过深（最多 ${MAX_DEPTH} 级）`,
      normalizedParentHpath: parentRes.hpath,
      normalizedTitle: titleRes.title,
      fullHpath: buildFullDocHpath(parentRes.hpath, titleRes.title),
      parentStatus: "existing",
      ambiguousCount: 0,
      existingPrefix: "/",
      missingSegments: [],
      hasSameNameDoc: false,
    };
  }

  const existingByHpath = new Map<string, number>();
  for (const doc of params.existingDocs) {
    const key = doc.hpath.replace(/\/+$/, "") || "/";
    existingByHpath.set(key, (existingByHpath.get(key) || 0) + 1);
  }

  let parentStatus: PathCreationPlan["parentStatus"] = "root";
  let ambiguousCount = 0;
  let existingPrefix = "/";
  let missingSegments: string[] = [];

  if (parentRes.segments.length > 0) {
    const matches = existingByHpath.get(parentRes.hpath) || 0;
    if (matches === 1) {
      parentStatus = "existing";
      existingPrefix = parentRes.hpath;
    } else if (matches > 1) {
      parentStatus = "ambiguous";
      ambiguousCount = matches;
      existingPrefix = parentRes.hpath;
    } else {
      parentStatus = "auto_create";
      // Find deepest existing ancestor prefix
      let matchedDepth = 0;
      for (let i = parentRes.segments.length - 1; i >= 1; i--) {
        const prefix = `/${parentRes.segments.slice(0, i).join("/")}`;
        if ((existingByHpath.get(prefix) || 0) > 0) {
          matchedDepth = i;
          existingPrefix = prefix;
          break;
        }
      }
      missingSegments = parentRes.segments.slice(matchedDepth);
    }
  }

  const fullHpath = buildFullDocHpath(parentRes.hpath, titleRes.title);
  const hasSameNameDoc = Boolean(titleRes.title && (existingByHpath.get(fullHpath) || 0) > 0);

  return {
    valid: true,
    normalizedParentHpath: parentRes.hpath,
    normalizedTitle: titleRes.title,
    fullHpath,
    parentStatus,
    ambiguousCount,
    existingPrefix,
    missingSegments,
    hasSameNameDoc,
  };
}

/**
 * Builds an exact hierarchical document tree from SiYuan internal `.sy` storage paths
 * (e.g. `/idA.sy` -> `/idA/idB.sy` -> `/idA/idB/idC.sy`).
 * Falls back to `hpath` prefix matching if `.sy` path is unavailable.
 */
export function buildDocHierarchy(docs: readonly DocTreeNodeInput[]): DocTreeNode[] {
  const byId = new Map<string, DocTreeNode>();
  for (const d of docs) {
    if (!d.id || byId.has(d.id)) continue;
    byId.set(d.id, {
      ...d,
      parentId: null,
      depth: 0,
      children: [],
    });
  }

  const byHpath = new Map<string, DocTreeNode>();
  for (const node of byId.values()) {
    if (!byHpath.has(node.hpath)) {
      byHpath.set(node.hpath, node);
    }
  }

  const roots: DocTreeNode[] = [];
  for (const node of byId.values()) {
    let parentId: string | null = null;

    // Extract parent ID from SiYuan internal storage path: "/parentId/childId.sy"
    if (node.path) {
      const cleanSy = node.path.replace(/^\/+/, "").replace(/\.sy$/i, "");
      const parts = cleanSy.split("/").filter(Boolean);
      if (parts.length >= 2) {
        const candidateParentId = parts[parts.length - 2];
        if (candidateParentId !== node.id && byId.has(candidateParentId)) {
          parentId = candidateParentId;
        }
      }
    }

    // Fallback: derive parent from hpath
    if (!parentId && node.hpath) {
      const idx = node.hpath.lastIndexOf("/");
      if (idx > 0) {
        const parentHpath = node.hpath.slice(0, idx);
        const parentNode = byHpath.get(parentHpath);
        if (parentNode && parentNode.id !== node.id) {
          parentId = parentNode.id;
        }
      }
    }

    node.parentId = parentId;
    if (parentId && byId.has(parentId)) {
      byId.get(parentId)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  const sortAndDepth = (nodes: DocTreeNode[], depth: number) => {
    nodes.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
    for (const n of nodes) {
      n.depth = depth;
      sortAndDepth(n.children, depth + 1);
    }
  };
  sortAndDepth(roots, 0);

  return roots;
}

/**
 * Generates a unique sibling title (`Title (2)`, `Title (3)`, ...) when the exact target hpath
 * already exists, preventing SiYuan's idempotent `createDocWithMd` from silently dropping content.
 */
export function resolveUniqueTitle(
  normalizedParentHpath: string,
  baseTitle: string,
  existingHpaths: ReadonlySet<string>,
): { title: string; fullHpath: string; renamed: boolean } {
  const initialFull = buildFullDocHpath(normalizedParentHpath, baseTitle);
  if (!existingHpaths.has(initialFull)) {
    return { title: baseTitle, fullHpath: initialFull, renamed: false };
  }
  for (let n = 2; n <= 99; n++) {
    const candidate = `${baseTitle} (${n})`;
    const full = buildFullDocHpath(normalizedParentHpath, candidate);
    if (!existingHpaths.has(full)) {
      return { title: candidate, fullHpath: full, renamed: true };
    }
  }
  const fallback = `${baseTitle} (${Date.now().toString().slice(-4)})`;
  return {
    title: fallback,
    fullHpath: buildFullDocHpath(normalizedParentHpath, fallback),
    renamed: true,
  };
}
