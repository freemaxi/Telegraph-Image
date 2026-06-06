export async function onRequestPost(context) {
  const { request, env, params } = context;
  const oldName = params.id;

  try {
    const body = await request.json();
    const newName = typeof body.newName === "string" ? body.newName.trim() : "";
    const validationError = validateNewName(oldName, newName);

    if (validationError) {
      return json({ success: false, error: validationError }, validationError === "new key already exists" ? 409 : 400);
    }

    const existing = await env.img_url.getWithMetadata(newName);
    if (existing && (existing.value !== null || existing.metadata !== null)) {
      return json({ success: false, error: "new key already exists" }, 409);
    }

    const oldRecord = await env.img_url.getWithMetadata(oldName);
    const oldMetadata = oldRecord && oldRecord.metadata ? oldRecord.metadata : null;
    const oldValue = oldRecord ? oldRecord.value : null;

    if (!oldMetadata && oldValue === null && !looksLikeTelegramFileName(oldName)) {
      return json({ success: false, error: "old key not found" }, 404);
    }

    const canonicalName = await resolveCanonicalName(env, oldName, oldRecord);
    const canonicalRecord = canonicalName !== oldName ? await env.img_url.getWithMetadata(canonicalName) : oldRecord;
    const canonicalMetadata = canonicalRecord && canonicalRecord.metadata ? canonicalRecord.metadata : null;
    const baseMetadata = canonicalMetadata || oldMetadata || defaultMetadata();
    const originalName = baseMetadata.originalName || canonicalName;
    const telegramFileId = baseMetadata.telegramFileId || getTelegramFileId(originalName) || getTelegramFileId(canonicalName) || getTelegramFileId(oldName);
    const renamedAt = new Date().toISOString();
    const cleanBaseMetadata = cleanAliasBaseMetadata(baseMetadata);
    const aliasMetadata = {
      ...cleanBaseMetadata,
      telegramFileId,
      originalName,
      displayName: newName,
      aliasOf: canonicalName,
      renamedAt,
    };
    const oldKeyMetadata = {
      ...baseMetadata,
      telegramFileId,
      originalName,
      displayName: newName,
      aliasName: newName,
      hiddenAliasTarget: newName,
      renamedAt,
    };

    await env.img_url.put(newName, canonicalName, { metadata: aliasMetadata });
    await env.img_url.put(oldName, oldValue || "", { metadata: oldKeyMetadata });

    return json({
      success: true,
      oldName,
      newName,
      url: `/file/${encodeURIComponent(newName)}`,
      metadata: aliasMetadata,
    });
  } catch (error) {
    return json({ success: false, error: error.message || "rename failed" }, 500);
  }
}

function cleanAliasBaseMetadata(metadata) {
  const {
    aliasName,
    displayName,
    hiddenAliasTarget,
    aliasOf,
    renamedAt,
    ...rest
  } = metadata;
  return rest;
}

async function resolveCanonicalName(env, name, initialRecord) {
  let currentName = name;
  let record = initialRecord;
  const visited = new Set();

  for (let i = 0; i < 4; i++) {
    if (visited.has(currentName)) break;
    visited.add(currentName);

    if (!record) {
      record = await env.img_url.getWithMetadata(currentName);
    }

    const metadata = record && record.metadata ? record.metadata : {};
    const targetName = metadata.aliasOf || (record && record.value) || metadata.originalName;
    if (!targetName || targetName === currentName) break;

    const targetRecord = await env.img_url.getWithMetadata(targetName);
    if (!targetRecord || (targetRecord.value === null && targetRecord.metadata === null)) break;

    currentName = targetName;
    record = targetRecord;
  }

  return currentName;
}

function validateNewName(oldName, newName) {
  if (!newName) return "newName cannot be empty";
  if (newName.length > 180) return "newName is too long";
  if (/[\/\\?#\x00-\x1F\x7F]/.test(newName)) return "newName contains invalid characters";
  if (newName === "." || newName === "..") return "newName cannot be . or ..";

  const oldExtension = getExtension(oldName);
  const newExtension = getExtension(newName);
  if (!newExtension) return "newName must include an extension";
  if (oldExtension && oldExtension.toLowerCase() !== newExtension.toLowerCase()) {
    return "newName extension must match oldName extension";
  }

  return "";
}

function getExtension(name) {
  const lastDot = name.lastIndexOf(".");
  if (lastDot <= 0 || lastDot === name.length - 1) return "";
  return name.slice(lastDot + 1);
}

function getTelegramFileId(name) {
  const lastDot = name.lastIndexOf(".");
  return lastDot > 0 ? name.slice(0, lastDot) : name;
}

function looksLikeTelegramFileName(name) {
  return getExtension(name) && getTelegramFileId(name).length > 30;
}

function defaultMetadata() {
  return { ListType: "None", Label: "None", TimeStamp: Date.now(), liked: false };
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
