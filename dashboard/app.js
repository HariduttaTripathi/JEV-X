const source = document.querySelector("#source");
const diagnostics = document.querySelector("#diagnostics");
const jir = document.querySelector("#jir");
const optimization = document.querySelector("#optimization");
const health = document.querySelector("#health");
const experiments = document.querySelector("#experiments");
const token = document.querySelector("#token");
const savedToken = sessionStorage.getItem("jev-dashboard-token");
if (savedToken) {
  token.value = savedToken;
}
token.addEventListener("change", () => {
  if (token.value) {
    sessionStorage.setItem("jev-dashboard-token", token.value);
  } else {
    sessionStorage.removeItem("jev-dashboard-token");
  }
});

async function requestJson(path, options) {
  const headers = new Headers(options?.headers);
  if (token.value) {
    headers.set("Authorization", `Bearer ${token.value}`);
  }
  const response = await fetch(path, { ...options, headers });
  const body = await response.json();
  if (!response.ok) {
    throw new Error(body.error || body.message || `HTTP ${response.status}`);
  }
  return body;
}

async function refreshHealth() {
  try {
    const body = await requestJson("/api/health");
    health.textContent = `Compiler: ${body.status}`;
  } catch (error) {
    health.textContent = `Compiler unavailable: ${error.message}`;
  }
}

async function refreshExperiments() {
  try {
    const body = await requestJson("/api/experiments?limit=20");
    experiments.textContent = JSON.stringify(body.experiments, null, 2);
  } catch (error) {
    experiments.textContent = error.message;
  }
}

document.querySelector("#compile").addEventListener("click", async () => {
  try {
    const body = await requestJson("/api/compile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: source.value }),
    });
    diagnostics.textContent = JSON.stringify(body.verification, null, 2);
    jir.textContent = JSON.stringify({
      jir: body.jir,
      cfg: body.cfg,
      ssa: body.ssa,
    }, null, 2);
  } catch (error) {
    diagnostics.textContent = error.message;
  }
});

document.querySelector("#optimize").addEventListener("click", async () => {
  try {
    const body = await requestJson("/api/optimize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: source.value }),
    });
    diagnostics.textContent = JSON.stringify({
      accepted: body.accepted,
      reason: body.reason,
    }, null, 2);
    optimization.textContent = JSON.stringify({
      appliedPasses: body.applied_passes,
      statistics: body.statistics,
      report: body.report,
    }, null, 2);
    await refreshExperiments();
  } catch (error) {
    diagnostics.textContent = error.message;
  }
});

refreshHealth();
refreshExperiments();
