"use client";
import { useEffect, useState } from "react";

export function useResource(
  api,
  resource,
  id,
  revision,
  filters,
  pollInterval = 8000,
  staff = false,
) {
  const [snapshot, setSnapshot] = useState({ key: null, data: null, error: "" });
  const filterKey = JSON.stringify(filters || {});
  const resourceKey = resource + "|" + (id || "") + "|" + filterKey;
  useEffect(() => {
    if (!resource) return;
    let current = true;
    let timer;
    let fetching = false;
    let blocked = false;
    async function load() {
      if (!current || fetching || blocked || (staff && document.hidden)) return;
      fetching = true;
      try {
        const result = await api.read(resource, id, JSON.parse(filterKey));
        if (current)
          setSnapshot({ key: resourceKey, data: result, error: "", updatedAt: Date.now() });
      } catch (issue) {
        const retryable = !issue.status || issue.status >= 500 || issue.status === 429;
        blocked = staff && !retryable;
        if (current)
          setSnapshot((previous) => ({
            key: resourceKey,
            // A temporary polling failure should not unmount an active call.
            data:
              previous.key === resourceKey && retryable && !staff
                ? previous.data
                : null,
            error: issue.message,
            code: issue.code,
            requestId: issue.requestId,
          }));
      } finally {
        fetching = false;
        if (current && !blocked && pollInterval > 0 && !(staff && document.hidden))
          timer = setTimeout(load, pollInterval);
      }
    }
    function visibility() {
      clearTimeout(timer);
      if (!document.hidden) void load();
    }
    if (staff) document.addEventListener("visibilitychange", visibility);
    void load();
    return () => {
      current = false;
      clearTimeout(timer);
      if (staff) document.removeEventListener("visibilitychange", visibility);
    };
  }, [api, resource, id, revision, filterKey, resourceKey, pollInterval, staff]);
  return {
    data: snapshot.key === resourceKey ? snapshot.data : null,
    error: snapshot.key === resourceKey ? snapshot.error : "",
    errorCode: snapshot.key === resourceKey ? snapshot.code : undefined,
    requestId: snapshot.key === resourceKey ? snapshot.requestId : undefined,
    updatedAt: snapshot.key === resourceKey ? snapshot.updatedAt : undefined,
    loading: Boolean(resource) && snapshot.key !== resourceKey,
  };
}
