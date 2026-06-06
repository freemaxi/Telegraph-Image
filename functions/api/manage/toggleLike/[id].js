export async function onRequest(context) {
    const { params, env } = context;

    console.log("Request ID:", params.id);

    const { key, record: value } = await resolveManageTarget(env, params.id);
    console.log("Current metadata:", value);

    // 如果记录不存在
    if (!value.metadata) return new Response(`Image metadata not found for ID: ${params.id}`, { status: 404 });

    // 切换 liked 状态并更新
    value.metadata.liked = !value.metadata.liked;
    await env.img_url.put(key, value.value || "", { metadata: value.metadata });

    console.log("Updated metadata:", value.metadata);

    return new Response(JSON.stringify({ success: true, liked: value.metadata.liked }), {
        headers: { 'Content-Type': 'application/json' },
    });
}

async function resolveManageTarget(env, id) {
    let key = id;
    let record = null;
    const visited = new Set();

    for (let i = 0; i < 4; i++) {
        if (visited.has(key)) break;
        visited.add(key);

        record = await env.img_url.getWithMetadata(key);
        const metadata = record && record.metadata ? record.metadata : {};
        const target = metadata.aliasOf || (record && record.value) || metadata.originalName;
        if (!target || target === key) break;

        const targetRecord = await env.img_url.getWithMetadata(target);
        if (!targetRecord || (targetRecord.value === null && targetRecord.metadata === null)) break;

        key = target;
        record = targetRecord;
    }

    return { key, record: record || { value: "", metadata: null } };
}
