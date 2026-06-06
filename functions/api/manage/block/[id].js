export async function onRequest(context) {
    // Contents of context object
    const {
      request, // same as existing Worker API
      env, // same as existing Worker API
      params, // if filename includes [id] or [[path]]
      waitUntil, // same as ctx.waitUntil in existing Worker API
      next, // used for middleware or to fetch assets
      data, // arbitrary space for passing data between middlewares
    } = context;
    console.log(env)
    console.log(params.id)
    const { key, record: value } = await resolveManageTarget(env, params.id);
    console.log(value)
    //"metadata":{"TimeStamp":19876541,"ListType":"None","rating_label":"None"}
    //change the metadata
    value.metadata = value.metadata || { ListType: "None", Label: "None", TimeStamp: Date.now(), liked: false };
    value.metadata.ListType = "Block"
    await env.img_url.put(key, value.value || "", {metadata: value.metadata});
    const info = JSON.stringify(value.metadata);
    return new Response(info);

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
