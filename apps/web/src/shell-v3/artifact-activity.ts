// Never persist file names, contents, or an author claim. A tab's recently
// opened IDs are only a sort/filter hint over a fresh, space-authorized list.
const limit = 50;
function storageKey(uid: string, space: string) {
  return "torchling:recent-artifacts:" + JSON.stringify([uid, space]);
}

function loadRecent(uid: string, space: string): string[] {
  if (typeof window === "undefined") return [];
  try {
    const value: unknown = JSON.parse(window.sessionStorage.getItem(storageKey(uid, space)) ?? "[]");
    return Array.isArray(value)
      ? value.filter((id): id is string => typeof id === "string").slice(0, limit)
      : [];
  } catch (error) {
    if (error instanceof DOMException || error instanceof SyntaxError) return [];
    throw error;
  }
}

export function createArtifactActivity(uid: string) {
  const uploads = new Map<string, Set<string>>();
  const opened = new Map<string, string[]>();
  function recent(space: string) {
    const ids = opened.get(space) ?? loadRecent(uid, space);
    opened.set(space, ids);
    return ids;
  }
  function save(space: string, ids: string[]) {
    opened.set(space, ids);
    if (typeof window === "undefined") return;
    try {
      window.sessionStorage.setItem(storageKey(uid, space), JSON.stringify(ids));
    } catch (error) {
      // Storage may be disabled. The in-memory list is still usable.
      if (!(error instanceof DOMException)) throw error;
    }
  }
  return {
    recent,
    viewed(space: string, id: string) {
      save(space, [id, ...recent(space).filter(key => key !== id)].slice(0, limit));
    },
    forget(space: string, id: string) {
      uploads.get(space)?.delete(id);
      save(space, recent(space).filter(key => key !== id));
    },
    // Only called on an acknowledged artifacts.create for the bound user.
    uploaded(actor: string, space: string, id: string) {
      if (actor !== uid || !space || !id) return;
      const ids = uploads.get(space) ?? new Set<string>();
      ids.add(id);
      uploads.set(space, ids);
    },
    hasUploads(space: string) {
      return Boolean(uploads.get(space)?.size);
    },
    isMine(space: string, id: string) {
      return uploads.get(space)?.has(id) === true;
    },
  };
}
