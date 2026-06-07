export async function onRequest(context) {
    const {
        request,
        env,
        params,
    } = context;

    const url = new URL(request.url);
    const resolved = await resolveImage(env, params.id);
    const effectiveName = resolved.fileName || params.id;
    let fileUrl = 'https://telegra.ph/file/' + effectiveName + url.search
    if (resolved.fileId || effectiveName.length > 39) {
        const fileId = resolved.fileId || effectiveName.split(".")[0];
        const formdata = new FormData();
        formdata.append("file_id", fileId);

        const requestOptions = {
            method: "POST",
            body: formdata,
            redirect: "follow"
        };
        // /file/AgACAgEAAxkDAAMDZt1Gzs4W8dQPWiQJxO5YSH5X-gsAAt-sMRuWNelGOSaEM_9lHHgBAAMCAANtAAM2BA.png
        //get the AgACAgEAAxkDAAMDZt1Gzs4W8dQPWiQJxO5YSH5X-gsAAt-sMRuWNelGOSaEM_9lHHgBAAMCAANtAAM2BA
        console.log(fileId)
        const filePath = await getFilePath(env, fileId);
        console.log(filePath)
        fileUrl = `https://api.telegram.org/file/bot${env.TG_Bot_Token}/${filePath}`;  

    }

    const response = await fetch(fileUrl, {
        method: request.method,
        headers: request.headers,
        body: request.body,
    });

    // Log response details
    console.log(response.ok, response.status);

    // If the response is OK, proceed with further checks
    if (response.ok) {
        // Allow the admin page to directly view the image
        if (request.headers.get('Referer') === `${url.origin}/admin`) {
            return await normalizeInlineFileResponse(response, effectiveName);
        }

        // Fetch KV metadata if available
        if (env.img_url) {
            const record = resolved.record || await env.img_url.getWithMetadata(params.id);
            console.log("Record:", record);

            // Ensure metadata exists and add default values for missing properties
            if (resolved.metadata || (record && record.metadata)) {
                const sourceMetadata = resolved.metadata || record.metadata;
                const metadata = {
                    ListType: sourceMetadata.ListType || "None",
                    Label: sourceMetadata.Label || "None",
                    TimeStamp: sourceMetadata.TimeStamp || Date.now(),
                    liked: sourceMetadata.liked !== undefined ? sourceMetadata.liked : false
                };

                // Handle based on ListType and Label
                if (metadata.ListType === "White") {
                    return await normalizeInlineFileResponse(response, effectiveName);
                } else if (metadata.ListType === "Block" || metadata.Label === "adult") {
                    const referer = request.headers.get('Referer');
                    const redirectUrl = referer ? "https://static-res.pages.dev/teleimage/img-block-compressed.png" : `${url.origin}/block-img.html`;
                    return Response.redirect(redirectUrl, 302);
                }

                // Check if WhiteList_Mode is enabled
                if (env.WhiteList_Mode === "true") {
                    return Response.redirect(`${url.origin}/whitelist-on.html`, 302);
                }

                return await normalizeInlineFileResponse(response, effectiveName);
            } else {
                // If metadata does not exist, initialize it in KV with default values
                await env.img_url.put(params.id, "", {
                    metadata: { ListType: "None", Label: "None", TimeStamp: Date.now(), liked: false },
                });
            }
        }

        // If no metadata or further actions required, moderate content and add to KV if needed
        const time = Date.now();
        if (env.ModerateContentApiKey) {
            const moderateResponse = await fetch(`https://api.moderatecontent.com/moderate/?key=${env.ModerateContentApiKey}&url=https://telegra.ph${url.pathname}${url.search}`);
            const moderateData = await moderateResponse.json();
            console.log("Moderate Data:", moderateData);

            if (env.img_url) {
                await env.img_url.put(params.id, "", {
                    metadata: { ListType: "None", Label: moderateData.rating_label, TimeStamp: time, liked: false },
                });
            }

            if (moderateData.rating_label === "adult") {
                return Response.redirect(`${url.origin}/block-img.html`, 302);
            }
        } else if (env.img_url) {
            // Add image to KV with default metadata if ModerateContentApiKey is not available
            console.log("KV not enabled for moderation, adding default metadata.");
            await env.img_url.put(params.id, "", {
                metadata: { ListType: "None", Label: "None", TimeStamp: time, liked: false },
            });
        }
    }

    return response.ok ? await normalizeInlineFileResponse(response, effectiveName) : response;

}

async function normalizeInlineFileResponse(response, fileName) {
    const headers = new Headers(response.headers);
    headers.delete("Content-Disposition");

    const currentType = headers.get("Content-Type") || "";
    if (!currentType.toLowerCase().startsWith("image/")) {
        const detectedType = await detectImageContentType(response);
        const fallbackType = contentTypeFromName(fileName);
        const contentType = detectedType || fallbackType;
        if (contentType) {
            headers.set("Content-Type", contentType);
        }
    }

    return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
    });
}

async function detectImageContentType(response) {
    if (!response.body) return "";
    try {
        const clone = response.clone();
        const reader = clone.body && clone.body.getReader ? clone.body.getReader() : null;
        if (!reader) return "";
        const result = await reader.read();
        if (reader.cancel) await reader.cancel();
        if (reader.releaseLock) reader.releaseLock();
        const bytes = result && result.value ? result.value : new Uint8Array();
        return contentTypeFromMagic(bytes);
    } catch (error) {
        console.warn("Unable to detect image content type:", error && error.message ? error.message : error);
        return "";
    }
}

function contentTypeFromMagic(bytes) {
    if (!bytes || bytes.length < 4) return "";
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return "image/gif";
    if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "image/webp";
    if (bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70 && bytes[8] === 0x61 && bytes[9] === 0x76 && bytes[10] === 0x69 && bytes[11] === 0x66) return "image/avif";
    return "";
}

function contentTypeFromName(fileName) {
    const extension = (fileName || "").split(".").pop().toLowerCase();
    const types = {
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        png: "image/png",
        gif: "image/gif",
        webp: "image/webp",
        avif: "image/avif",
        svg: "image/svg+xml",
    };
    return types[extension] || "";
}

async function resolveImage(env, id) {
    if (!env.img_url) return { fileName: id, fileId: id.length > 39 ? getTelegramFileId(id) : "", record: null, metadata: null };

    const visited = new Set();
    let currentName = id;
    let record = null;
    let metadata = null;
    let canonicalMetadata = null;

    for (let i = 0; i < 4; i++) {
        if (visited.has(currentName)) break;
        visited.add(currentName);

        record = await env.img_url.getWithMetadata(currentName);
        if (!record || (!record.metadata && record.value === null)) break;

        metadata = mergeMetadata(metadata, record.metadata);
        const targetName = record.metadata && (record.metadata.aliasOf || record.metadata.originalName) || record.value;
        if (!targetName || targetName === currentName) break;
        currentName = targetName;
        canonicalMetadata = record.metadata || canonicalMetadata;
    }

    if (record && record.metadata) {
        canonicalMetadata = record.metadata;
    }
    metadata = mergeSafetyMetadata(metadata, canonicalMetadata);
    const fileName = (metadata && (metadata.originalName || metadata.aliasOf)) || currentName || id;
    const fileId = metadata && metadata.telegramFileId ? metadata.telegramFileId : (fileName.length > 39 ? getTelegramFileId(fileName) : "");
    return { fileName, fileId, record, metadata };
}

function mergeMetadata(previous, next) {
    if (!previous) return next || null;
    if (!next) return previous;
    return { ...next, ...previous };
}

function mergeSafetyMetadata(metadata, canonicalMetadata) {
    if (!metadata || !canonicalMetadata) return metadata || canonicalMetadata || null;
    return {
        ...metadata,
        ListType: canonicalMetadata.ListType || metadata.ListType,
        Label: canonicalMetadata.Label || metadata.Label,
        liked: canonicalMetadata.liked !== undefined ? canonicalMetadata.liked : metadata.liked,
    };
}

function getTelegramFileId(name) {
    if (!name) return "";
    const lastDot = name.lastIndexOf(".");
    return lastDot > 0 ? name.slice(0, lastDot) : name;
}

async function getFilePath(env, file_id) {
    try {
        const url = `https://api.telegram.org/bot${env.TG_Bot_Token}/getFile?file_id=${file_id}`;
        const res = await fetch(url, {
            method: 'GET',
        });

        if (!res.ok) {
            console.error(`HTTP error! status: ${res.status}`);
            return null;
        }

        const responseData = await res.json();
        const { ok, result } = responseData;

        if (ok && result) {
            return result.file_path;
        } else {
            console.error('Error in response data:', responseData);
            return null;
        }
    } catch (error) {
        console.error('Error fetching file path:', error.message);
        return null;
    }
}
