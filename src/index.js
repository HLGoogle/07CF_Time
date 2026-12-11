const DEFAULT_CONFIG = {
  enabled: true,
  times: ["01:17", "06:43"],
  repo: "HLGoogle/07CF_Time",
  workflow: "ping.yml",
  ref: "main",
};

const MAX_HISTORY = 200;

function getBeijingNow() {
  const now = new Date(Date.now() + 8 * 3600 * 1000);
  return {
    date: now.toISOString().slice(0, 10),
    hhmm: now.toISOString().slice(11, 16),
    full: now.toISOString().replace("T", " ").slice(0, 19),
  };
}

async function triggerGithub(env, cfg, source) {
  const bj = getBeijingNow();
  const repo = (cfg.repo || "").trim();
  const workflow = (cfg.workflow || "").trim();
  const wf = encodeURIComponent(workflow);
  const url = `https://api.github.com/repos/${repo}/actions/workflows/${wf}/dispatches`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.GH_TOKEN}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "Cloudflare-Worker-Cron",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ ref: (cfg.ref || "main").trim() || "main" }),
  });

  const ok = res.ok;
  const detail = ok
    ? "触发成功 (HTTP " + res.status + ")"
    : "失败 (" + res.status + "): " + (await res.text());

  const record = { time: bj.full, repo, workflow, source, ok, detail };
  const history = (await env.KV.get("history", "json")) || [];
  history.unshift(record);
  if (history.length > MAX_HISTORY) history.length = MAX_HISTORY;
  await env.KV.put("history", JSON.stringify(history));
  return record;
}

function renderHTML() {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>CF 定时任务控制台</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0f172a; color: #e2e8f0; margin: 0; padding: 24px; }
    .card { max-width: 540px; margin: 0 auto; background: #1e293b; border-radius: 12px; padding: 24px; box-shadow: 0 10px 25px rgba(0,0,0,.3); }
    h2 { margin-top: 0; font-size: 20px; }
    label { display: block; font-size: 13px; color: #94a3b8; margin: 12px 0 6px; }
    input[type=text], input[type=password], input[type=time] {
      width: 100%; box-sizing: border-box; padding: 10px; border-radius: 8px;
      border: 1px solid #334155; background: #0f172a; color: #f8fafc; font-size: 14px;
    }
    .row { display: flex; gap: 8px; align-items: center; margin-top: 8px; }
    button { cursor: pointer; border: none; border-radius: 8px; padding: 10px 16px; font-size: 14px; font-weight: 600; }
    .btn-primary { background: #3b82f6; color: #fff; }
    .btn-green { background: #10b981; color: #fff; width: 100%; margin-top: 12px; }
    .btn-red { background: #ef4444; color: #fff; padding: 6px 10px; font-size: 12px; }
    .btn-gray { background: #475569; color: #fff; }
    .btn-sm { padding: 5px 10px; font-size: 12px; }
    .tag { display: flex; justify-content: space-between; align-items: center; background: #0f172a; padding: 8px 12px; border-radius: 8px; margin-top: 6px; }
    .hist-head { display: flex; justify-content: space-between; align-items: center; margin-top: 20px; margin-bottom: 8px; font-size: 13px; color: #94a3b8; }
    .hist-box { max-height: 300px; overflow-y: auto; background: #0f172a; border-radius: 8px; padding: 8px 12px; font-size: 13px; }
    .hist-item { padding: 8px 0; border-bottom: 1px solid #1e293b; line-height: 1.5; }
    .hist-item:last-child { border-bottom: none; }
    .ok { color: #34d399; }
    .err { color: #f87171; }
    .muted { color: #64748b; font-size: 12px; }
    .hide { display: none; }
  </style>
</head>
<body>
  <div class="card">
    <h2>CF 定时任务控制台</h2>
    <div id="loginBox">
      <label>管理密码</label>
      <input type="password" id="pwd" placeholder="输入 ADMIN_PWD" />
      <button class="btn-primary" style="width:100%;margin-top:12px" onclick="login()">进入控制台</button>
    </div>

    <div id="panel" class="hide">
      <div class="row" style="justify-content:space-between">
        <span>自动定时开关</span>
        <input type="checkbox" id="enabled" style="width:20px;height:20px" />
      </div>

      <label>目标仓库 (owner/repo)</label>
      <input type="text" id="repo" />

      <label>工作流文件名</label>
      <input type="text" id="workflow" />

      <label>分支</label>
      <input type="text" id="ref" />

      <label>每日触发时间（北京时间）</label>
      <div class="row">
        <input type="time" id="newTime" />
        <button class="btn-gray" onclick="addTime()">添加</button>
      </div>
      <div id="timeList"></div>

      <button class="btn-primary" style="width:100%;margin-top:16px" onclick="saveConfig()">保存设置</button>
      <button class="btn-green" onclick="runNow()">立即手动启动一次</button>

      <div class="hist-head">
        <span id="histCount">运行记录（最近 200 条）</span>
        <div class="row" style="margin-top:0">
          <button class="btn-gray btn-sm" onclick="load()">刷新</button>
          <button class="btn-red btn-sm" onclick="clearHistory()">清除记录</button>
        </div>
      </div>
      <div class="hist-box" id="histBox">加载中...</div>
    </div>
  </div>

  <script>
    let times = [];
    const getPwd = () => localStorage.getItem("cf_admin_pwd") || "";

    async function api(path, method = "GET", body = null) {
      const res = await fetch(path, {
        method,
        headers: { "Content-Type": "application/json", "X-Admin-Pwd": getPwd() },
        body: body ? JSON.stringify(body) : null,
      });
      if (res.status === 401) {
        localStorage.removeItem("cf_admin_pwd");
        document.getElementById("loginBox").classList.remove("hide");
        document.getElementById("panel").classList.add("hide");
        throw new Error("密码错误");
      }
      return res.json();
    }

    async function login() {
      localStorage.setItem("cf_admin_pwd", document.getElementById("pwd").value);
      await load();
    }

    function renderTimes() {
      const box = document.getElementById("timeList");
      box.innerHTML = times.map((t, i) =>
        '<div class="tag"><span>' + t + '</span><button class="btn-red" onclick="delTime(' + i + ')">删除</button></div>'
      ).join("");
    }

    function addTime() {
      const v = document.getElementById("newTime").value;
      if (v && !times.includes(v)) { times.push(v); times.sort(); renderTimes(); }
    }

    function delTime(i) { times.splice(i, 1); renderTimes(); }

    function renderHistory(list) {
      document.getElementById("histCount").innerText = "运行记录（共 " + list.length + " / 200 条）";
      const box = document.getElementById("histBox");
      if (!list.length) {
        box.innerHTML = '<div class="muted" style="padding:8px 0">暂无执行记录</div>';
        return;
      }
      box.innerHTML = list.map((s) => {
        const tag = s.source === "manual" ? "手动" : "自动";
        const cls = s.ok ? "ok" : "err";
        const target = s.repo ? (' <span class="muted">[' + s.repo + ']</span>') : "";
        return '<div class="hist-item"><div>' + s.time + '（' + tag + '）' + target + '</div><div class="' + cls + '">' + s.detail + '</div></div>';
      }).join("");
    }

    async function load() {
      try {
        const data = await api("/api/status");
        document.getElementById("loginBox").classList.add("hide");
        document.getElementById("panel").classList.remove("hide");
        document.getElementById("enabled").checked = data.config.enabled;
        document.getElementById("repo").value = data.config.repo;
        document.getElementById("workflow").value = data.config.workflow;
        document.getElementById("ref").value = data.config.ref;
        times = data.config.times || [];
        renderTimes();
        renderHistory(data.history || []);
      } catch (e) { alert(e.message); }
    }

    async function saveConfig() {
      const cfg = {
        enabled: document.getElementById("enabled").checked,
        repo: document.getElementById("repo").value,
        workflow: document.getElementById("workflow").value,
        ref: document.getElementById("ref").value,
        times,
      };
      await api("/api/config", "POST", cfg);
      alert("设置已保存！");
      load();
    }

    async function runNow() {
      document.getElementById("histBox").innerHTML = '<div class="muted" style="padding:8px 0">正在触发...</div>';
      await api("/api/trigger", "POST");
      await load();
    }

    async function clearHistory() {
      if (!confirm("确定要清除所有历史记录吗？")) return;
      await api("/api/clear", "POST");
      await load();
    }

    if (getPwd()) load();
  </script>
</body>
</html>`;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/" && request.method === "GET") {
      return new Response(renderHTML(), { headers: { "Content-Type": "text/html; charset=utf-8" } });
    }

    const pwd = request.headers.get("X-Admin-Pwd");
    if (!env.ADMIN_PWD || pwd !== env.ADMIN_PWD) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
    }

    if (url.pathname === "/api/status" && request.method === "GET") {
      const config = (await env.KV.get("config", "json")) || DEFAULT_CONFIG;
      const history = (await env.KV.get("history", "json")) || [];
      return Response.json({ config, history });
    }

    if (url.pathname === "/api/config" && request.method === "POST") {
      const body = await request.json();
      await env.KV.put("config", JSON.stringify(body));
      return Response.json({ ok: true });
    }

    if (url.pathname === "/api/trigger" && request.method === "POST") {
      const config = (await env.KV.get("config", "json")) || DEFAULT_CONFIG;
      const status = await triggerGithub(env, config, "manual");
      return Response.json(status);
    }

    if (url.pathname === "/api/clear" && request.method === "POST") {
      await env.KV.put("history", "[]");
      return Response.json({ ok: true });
    }

    return new Response("Not Found", { status: 404 });
  },

  async scheduled(event, env) {
    const cfg = (await env.KV.get("config", "json")) || DEFAULT_CONFIG;
    if (!cfg.enabled || !Array.isArray(cfg.times)) return;

    const bj = getBeijingNow();
    if (!cfg.times.includes(bj.hhmm)) return;

    const stamp = `${bj.date} ${bj.hhmm}`;
    const lastFired = await env.KV.get("last_fired_minute");
    if (lastFired === stamp) return;

    await env.KV.put("last_fired_minute", stamp, { expirationTtl: 180 });
    await triggerGithub(env, cfg, "auto");
  },
};
