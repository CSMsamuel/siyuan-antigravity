const BLOCK_ID_RE = /\b(\d{14}-[a-z0-9]{7})\b/gi;
const BLOCK_ID_EXACT_RE = /^\d{14}-[a-z0-9]{7}$/i;
const GUTTER_MIME_PREFIX = "application/siyuan-gutter";
const ZWSP = "\u200b";

export interface DragElementLike {
  getAttribute?: (name: string) => string | null;
  classList?: { contains: (cls: string) => boolean };
  querySelectorAll?: (selector: string) => Iterable<DragElementLike> | ArrayLike<DragElementLike>;
  contains?: (other: any) => boolean;
}

export interface DataTransferLike {
  types?: Iterable<string> | ArrayLike<string>;
  getData?: (type: string) => string;
}

function collectIdsFromString(text: string, target: Set<string>): void {
  if (!text) return;
  for (const m of text.matchAll(BLOCK_ID_RE)) {
    if (m[1]) {
      target.add(m[1].toLowerCase());
    }
  }
}

function toArray<T>(items: Iterable<T> | ArrayLike<T> | undefined | null): T[] {
  if (!items) return [];
  return Array.from(items as ArrayLike<T>);
}

/**
 * Extracts ONLY the exact block/document ID(s) intentionally dragged by the user in SiYuan.
 *
 * Important SiYuan internals:
 * 1. During a Protyle gutter drag, `window.siyuan.dragElement` is the ENTIRE `protyle.wysiwyg.element`
 *    and `dataTransfer.getData(gutterType)` is the ENTIRE `protyle.wysiwyg.element.innerHTML`!
 *    The actual dragged block ID(s) live inside the `dataTransfer.types` MIME key itself:
 *    `application/siyuan-gutter<nodeType>\u200b<subtype>\u200b<selectIds>[\u200b<workspaceDir>]`.
 * 2. Never recursively scan `[data-node-id]` inside `protyle.wysiwyg.element` or file-tree `<li>`
 *    subtrees, and never regex-scrape `text/html` (which contains child/ref/notebook IDs).
 */
export function extractSiYuanDroppedBlockIds(params: {
  dragElement?: DragElementLike | null;
  dataTransfer?: DataTransferLike | null;
}): string[] {
  const { dragElement, dataTransfer } = params;
  const types = toArray(dataTransfer?.types);

  // 1. Protyle gutter drag: parse selectIds strictly from the MIME type key (NEVER getData HTML)
  const gutterTypes = types.filter((t) => t.toLowerCase().startsWith(GUTTER_MIME_PREFIX));
  if (gutterTypes.length > 0) {
    const gutterIds = new Set<string>();
    for (const type of gutterTypes) {
      const suffix = type.slice(GUTTER_MIME_PREFIX.length);
      const parts = suffix.split(ZWSP);
      // Format: [nodeType, subtype, selectIds, optionalWorkspaceDir]
      if (parts.length >= 3 && parts[2]) {
        collectIdsFromString(parts[2], gutterIds);
      }
      if (gutterIds.size === 0) {
        collectIdsFromString(suffix, gutterIds);
      }
    }
    if (gutterIds.size > 0) {
      return [...gutterIds];
    }
    // Fallback for gutter drag if key had no IDs: ONLY selected blocks inside wysiwyg
    if (dragElement?.querySelectorAll) {
      const selected = toArray(
        dragElement.querySelectorAll(".protyle-wysiwyg__select[data-node-id]"),
      );
      const selIds = collectTopLevelElementIds(selected);
      if (selIds.length > 0) return selIds;
    }
    return [];
  }

  // 2. Inspect window.siyuan.dragElement carefully (NO blind descendant recursion)
  if (dragElement) {
    const isWysiwygRoot = Boolean(dragElement.classList?.contains("protyle-wysiwyg"));

    if (isWysiwygRoot) {
      // Only extract explicitly selected blocks, never the entire document
      const selected = toArray(
        dragElement.querySelectorAll?.(".protyle-wysiwyg__select[data-node-id]"),
      );
      const selIds = collectTopLevelElementIds(selected);
      if (selIds.length > 0) return selIds;
    } else {
      // Single dragged block, file-tree <li>, outline item, or backlink item
      const directNodeId = dragElement.getAttribute?.("data-node-id")?.trim() || "";
      if (BLOCK_ID_EXACT_RE.test(directNodeId)) {
        return [directNodeId.toLowerCase()];
      }

      // Inline block-ref span (<span data-type="block-ref" data-id="...">)
      const directDataId = dragElement.getAttribute?.("data-id")?.trim() || "";
      const dragDataType = dragElement.getAttribute?.("data-type") || "";
      if (
        BLOCK_ID_EXACT_RE.test(directDataId) &&
        (dragDataType.includes("block-ref") || !dragDataType)
      ) {
        return [directDataId.toLowerCase()];
      }

      // Multi-selected file tree / outline container
      const focused = toArray(
        dragElement.querySelectorAll?.(".b3-list-item--focus[data-node-id]"),
      );
      const focusedIds = collectTopLevelElementIds(focused);
      if (focusedIds.length > 0) return focusedIds;
    }
  }

  // 3. Other SiYuan custom MIME types (non-HTML structured payloads only)
  const siyuanCustomTypes = types.filter(
    (t) =>
      t.toLowerCase().startsWith("application/siyuan") &&
      !t.toLowerCase().startsWith(GUTTER_MIME_PREFIX),
  );
  if (siyuanCustomTypes.length > 0) {
    const customIds = new Set<string>();
    for (const type of siyuanCustomTypes) {
      collectIdsFromString(type, customIds);
      const val = dataTransfer?.getData?.(type) || "";
      if (val && !/<[a-z][\s\S]*>/i.test(val)) {
        collectIdsFromString(val, customIds);
      }
    }
    if (customIds.size > 0) return [...customIds];
  }

  // 4. Plain-text fallback: only explicit SiYuan block links or bare IDs (NEVER text/html)
  const plain = (dataTransfer?.getData?.("text/plain") || "").trim();
  if (plain) {
    const plainIds = new Set<string>();
    if (BLOCK_ID_EXACT_RE.test(plain)) {
      plainIds.add(plain.toLowerCase());
    } else {
      for (const m of plain.matchAll(/\(\((\d{14}-[a-z0-9]{7})(?:\s+[^)]*)?\)\)/gi)) {
        if (m[1]) plainIds.add(m[1].toLowerCase());
      }
      for (const m of plain.matchAll(/siyuan:\/\/blocks\/(\d{14}-[a-z0-9]{7})/gi)) {
        if (m[1]) plainIds.add(m[1].toLowerCase());
      }
    }
    if (plainIds.size > 0) return [...plainIds];
  }

  return [];
}

function collectTopLevelElementIds(elements: DragElementLike[]): string[] {
  const topLevel = elements.filter(
    (el) => !elements.some((other) => other !== el && other.contains?.(el)),
  );
  const ids = new Set<string>();
  for (const el of topLevel) {
    const id = el.getAttribute?.("data-node-id")?.trim() || "";
    if (BLOCK_ID_EXACT_RE.test(id)) {
      ids.add(id.toLowerCase());
    }
  }
  return [...ids];
}
