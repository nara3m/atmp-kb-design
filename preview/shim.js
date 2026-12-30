// Only used by the GitHub preview. It stands in for the server with made-up answers.
(function () {
  var me = document.currentScript;
  var base = me.dataset.base;
  var roles = ["visitor", "viewer", "editor", "senior_editor", "admin"];
  var role = "visitor";
  try {
    role = localStorage.getItem("kb-preview-role") || "admin";
    if (role === "visitor") localStorage.removeItem("kb-token");
    else localStorage.setItem("kb-token", "preview");
  } catch (e) {}

  var user = { uid: "me", name: "Demo " + role.replace("_", " "), affiliation: "Demo University", email: "demo@example.org", role: role, verified: true, approved: role !== "viewer" };
  var person = function (uid, name, r) {
    return { uid: uid, name: name, affiliation: "Demo Institute", email: uid + "@example.org", role: r, approved: true };
  };
  var day = function (i) { return new Date(Date.now() - i * 86400000).toISOString(); };

  function answer(path, method) {
    if (path === "/api/me") return role === "visitor" ? [401, { error: "Please sign in first." }] : [200, user];
    if (path.indexOf("/api/visits") === 0) return [200, { id: "preview" }];
    if (method !== "GET") return [400, { error: "This is a preview. Nothing is saved." }];
    if (path === "/api/users/pending") return [200, { users: [person("waiting", "Waiting Person", "viewer")] }];
    if (path === "/api/users/team") return [200, { users: [person("me", user.name, "admin"), person("ed", "Demo Editor", "editor"), person("se", "Demo Senior Editor", "senior_editor")] }];
    if (path === "/api/admin/health")
      return [200, {
        repo: { status: "ok", repo: "demo/records", records: 12, highestId: 12, warnings: [] },
        site: { status: "ok", builtAt: day(0), pages: 22, seconds: 20 },
        database: { status: "ok", users: 5, approved: 4, waiting: 1, sessions7: 9, sessions30: 31 },
      }];
    if (path === "/api/admin/usage") {
      var daily = [];
      for (var i = 29; i >= 0; i--) daily.push({ date: day(i).slice(0, 10), visits: (i * 7) % 5, visitors: (i * 3) % 3 });
      return [200, { days: 30, truncated: false, totals: { visits: 31, visitors: 4, pages: 88, returning: 20, averageMinutes: 6.5, medianMinutes: 4 }, daily: daily, topRecords: [{ id: "A001", visits: 9 }, { id: "A002", visits: 5 }], affiliations: [{ name: "Demo University", people: 3 }] }];
    }
    if (path === "/api/admin/update") return [200, { configured: false }];
    return [404, { error: "Not part of the preview." }];
  }

  var realFetch = window.fetch.bind(window);
  window.fetch = function (input, options) {
    var url = new URL(typeof input === "string" ? input : input.url || input.href, location.href);
    var path = url.pathname.indexOf(base + "/") === 0 ? url.pathname.slice(base.length) : url.pathname;
    if (url.origin !== location.origin || path.indexOf("/api/") !== 0) return realFetch(input, options);
    var reply = function (a) { return new Response(JSON.stringify(a[1]), { status: a[0], headers: { "Content-Type": "application/json" } }); };
    if (path === "/api/record") {
      var id = url.searchParams.get("id") || "";
      return realFetch(base + "/preview-records/" + encodeURIComponent(id) + ".json").then(function (r) {
        return r.ok ? r.json().then(function (record) { return reply([200, { record: record, sha: "preview" }]); }) : reply([404, { error: "No such record." }]);
      });
    }
    return Promise.resolve(reply(answer(path, ((options && options.method) || "GET").toUpperCase())));
  };

  document.addEventListener("DOMContentLoaded", function () {
    var bar = document.createElement("div");
    bar.style.cssText = "position:fixed;left:8px;bottom:8px;z-index:9999;background:#111;color:#fff;border:2px solid #f9a825;border-radius:8px;padding:6px 10px;font:13px system-ui";
    bar.textContent = "Preview " + me.dataset.version + " with dummy data. View as ";
    var select = document.createElement("select");
    roles.forEach(function (r) { select.add(new Option(r.replace("_", " "), r, false, r === role)); });
    select.onchange = function () {
      try {
        localStorage.setItem("kb-preview-role", select.value);
        sessionStorage.clear();
        localStorage.removeItem("kb-hint");
      } catch (e) {}
      location.reload();
    };
    bar.appendChild(select);
    document.body.appendChild(bar);
  });
})();
