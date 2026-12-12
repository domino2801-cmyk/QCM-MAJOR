import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ACCOUNT_STORAGE_BUCKETS,
  collectAccountStoragePaths,
  removeAccountStorageObjects
} from "../supabase/functions/admin-delete-account/storage-cleanup.mjs";

const USER_ID = "893487e3-83f1-4f11-977f-0a44ddb59e1f";

function mockStorage({ pages = {}, removeError = null, listError = null } = {}) {
  const calls = { list: [], remove: [] };
  const storage = {
    from(bucket) {
      return {
        async list(path, options) {
          calls.list.push({ bucket, path, options });
          if (listError) return { data: null, error: listError };
          const key = `${bucket}/${path}/0`;
          const entries = pages[key] ?? [];
          return {
            data: entries.slice(options.offset, options.offset + options.limit),
            error: null
          };
        },
        async remove(paths) {
          calls.remove.push({ bucket, paths });
          return { data: null, error: removeError };
        }
      };
    }
  };
  return { storage, calls };
}

test("only lists the exact account UUID folder and nested paths", async () => {
  const { storage, calls } = mockStorage({
    pages: {
      [`candidate-fiches/${USER_ID}/0`]: [
        { name: "cv.pdf", id: "file-1", metadata: { size: 12 } },
        { name: "versions", id: null, metadata: null }
      ],
      [`candidate-fiches/${USER_ID}/versions/0`]: [
        { name: "v1.pdf", id: "file-2", metadata: { size: 8 } }
      ]
    }
  });

  const paths = await collectAccountStoragePaths(storage, "candidate-fiches", USER_ID);

  assert.deepEqual(paths, [
    `${USER_ID}/cv.pdf`,
    `${USER_ID}/versions/v1.pdf`
  ]);
  assert.ok(calls.list.every(call => call.path === USER_ID || call.path.startsWith(USER_ID + "/")));
  assert.ok(calls.list.every(call => call.options.limit === 1000));
});

test("does not list or remove another user's folder or the official templates bucket", async () => {
  const { storage, calls } = mockStorage({
    pages: {
      [`candidate-fiches/${USER_ID}/0`]: [
        { name: "cv.pdf", id: "file-1", metadata: { size: 12 } }
      ]
    }
  });

  const result = await removeAccountStorageObjects(storage, USER_ID);

  assert.equal(result.complete, true);
  assert.deepEqual(result.buckets.map(item => item.bucket), ACCOUNT_STORAGE_BUCKETS);
  assert.ok(calls.list.every(call => call.path === USER_ID || call.path.startsWith(USER_ID + "/")));
  assert.ok(calls.remove.every(call => call.bucket !== "gabarits"));
  assert.deepEqual(calls.remove, [{
    bucket: "candidate-fiches",
    paths: [`${USER_ID}/cv.pdf`]
  }]);
});

test("removes more than 1000 objects in separate API batches", async () => {
  const entries = Array.from({ length: 1001 }, (_, index) => ({
    name: `file-${index}.pdf`,
    id: `id-${index}`,
    metadata: { size: 1 }
  }));
  const { storage, calls } = mockStorage({
    pages: {
      [`anc-submissions/${USER_ID}/0`]: entries
    }
  });

  const result = await removeAccountStorageObjects(storage, USER_ID, ["anc-submissions"]);

  assert.equal(result.removed, 1001);
  assert.deepEqual(calls.remove.map(call => call.paths.length), [1000, 1]);
});

test("fails closed on unsafe path segments", async () => {
  const { storage, calls } = mockStorage({
    pages: {
      [`candidate-fiches/${USER_ID}/0`]: [
        { name: "../other-user", id: null, metadata: null }
      ]
    }
  });

  await assert.rejects(
    collectAccountStoragePaths(storage, "candidate-fiches", USER_ID),
    /Unsafe Storage path segment/
  );
  assert.equal(calls.remove.length, 0);
});

test("does not delete if listing fails", async () => {
  const { storage, calls } = mockStorage({
    listError: { message: "permission denied" }
  });

  await assert.rejects(
    removeAccountStorageObjects(storage, USER_ID, ["candidate-fiches"]),
    /Storage listing failed/
  );
  assert.equal(calls.remove.length, 0);
});

test("propagates Storage API removal failures", async () => {
  const { storage, calls } = mockStorage({
    pages: {
      [`candidate-fiches/${USER_ID}/0`]: [
        { name: "cv.pdf", id: "file-1", metadata: { size: 12 } }
      ]
    },
    removeError: { message: "storage unavailable" }
  });

  await assert.rejects(
    removeAccountStorageObjects(storage, USER_ID, ["candidate-fiches"]),
    /Storage removal failed/
  );
  assert.equal(calls.remove.length, 1);
});

test("rejects a bucket outside the explicit allowlist", async () => {
  const { storage, calls } = mockStorage();

  await assert.rejects(
    removeAccountStorageObjects(storage, USER_ID, ["gabarits"]),
    /not allowlisted/
  );
  assert.equal(calls.list.length, 0);
});

test("preflights every bucket before deleting any object", async () => {
  const { storage, calls } = mockStorage({
    pages: {
      [`anc-submissions/${USER_ID}/0`]: [
        { name: "file.pdf", id: "file-1", metadata: { size: 1 } }
      ]
    },
    listError: null
  });
  const originalFrom = storage.from.bind(storage);
  storage.from = bucket => {
    const client = originalFrom(bucket);
    if (bucket === "candidate-fiches") {
      return {
        ...client,
        async list(path, options) {
          calls.list.push({ bucket, path, options });
          return { data: null, error: { message: "listing denied" } };
        }
      };
    }
    return client;
  };

  await assert.rejects(
    removeAccountStorageObjects(storage, USER_ID, ["anc-submissions", "candidate-fiches"]),
    /Storage listing failed/
  );
  assert.equal(calls.remove.length, 0);
});

test("Edge Function keeps admin gates and only cleans Storage after Auth deletion", () => {
  const source = readFileSync(
    new URL("../supabase/functions/admin-delete-account/index.ts", import.meta.url),
    "utf8"
  );
  const callerCheck = source.indexOf("callerClient.auth.getUser(token)");
  const adminCheck = source.indexOf('callerClient.rpc("doctrine_is_admin")');
  const selfDeleteCheck = source.indexOf("caller.id === targetId");
  const authDelete = source.indexOf("adminClient.auth.admin.deleteUser(targetId, false)");
  const storageCleanup = source.indexOf("removeAccountStorageObjects(adminClient.storage, targetId)");

  assert.ok(source.includes("match(/^Bearer\\\\s+(.+)$/i)"), "Bearer parser must match whitespace between scheme and token");
  assert.ok(callerCheck >= 0);
  assert.ok(adminCheck > callerCheck);
  assert.ok(selfDeleteCheck > callerCheck);
  assert.ok(authDelete > adminCheck);
  assert.ok(storageCleanup > authDelete);
  assert.match(source, /targetRole === "admin"/);
  assert.match(source, /already_deleted: alreadyDeleted/);
  assert.match(source, /storage_cleanup_complete: false/);
  assert.match(source, /storage_cleanup_complete: true/);
  assert.doesNotMatch(source, /from\(["']storage\.objects["']\)\.delete/);
  assert.doesNotMatch(source, /from\(["']auth\.users["']\)\.delete/);
});
