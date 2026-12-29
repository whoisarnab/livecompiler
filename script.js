(() => {
  "use strict";

  const config = window.MINICC_CONFIG || {};
  const configuredOrigin = typeof config.apiBaseUrl === "string" ? config.apiBaseUrl.trim() : "";
  const apiOrigin = (configuredOrigin || window.location.origin).replace(/\/+$/, "");
  const apiRoot = `${apiOrigin}/api/v1`;
  const starterSource = `let greeting: string = "Hello, world!";
print(greeting);`;

  const editor = document.querySelector("#source-editor");
  const highlighter = document.querySelector("#highlighted-source");
  const lineNumbers = document.querySelector("#line-numbers");
  const compileButton = document.querySelector("#compile-button");
  const analyzeButton = document.querySelector("#analyze-button");
  const loadExampleButton = document.querySelector("#load-example");
  const exampleSelect = document.querySelector("#example-select");
  const connectionStatus = document.querySelector("#connection-status");
  const connectionLabel = document.querySelector("#connection-label");
  const connectionAlert = document.querySelector("#connection-alert");
  const connectionMessage = document.querySelector("#connection-message");
  const compileStatus = document.querySelector("#compile-status");
  const tabs = [...document.querySelectorAll(".result-tab")];
  const panels = [...document.querySelectorAll(".result-panel")];
  const copyOutputButton = document.querySelector("#copy-output");
  const copyCButton = document.querySelector("#copy-c");
  const toast = document.querySelector("#toast");

  const examples = {
    hello: {
      source: `print("Hello, world!");`,
      note: "A string literal and the built-in print function."
    },
    arithmetic: {
      source: `let subtotal: int = 18;
let count: int = 4;
let total: int = subtotal + count * 2;
print(total);`,
      note: "Typed integers and operator precedence."
    },
    conditions: {
      source: `let score: int = 85;

if (score >= 80) {
    print("Passed");
} else {
    print("Try again");
}`,
      note: "A boolean comparison with if / else blocks."
    },
    loops: {
      source: `let i: int = 1;

while (i <= 5) {
    print(i);
    i = i + 1;
}`,
      note: "A while loop, assignment, and increment."
    },
    functions: {
      source: `fn add(a: int, b: int): int {
    return a + b;
}

let result: int = add(10, 32);
print(result);`,
      note: "A typed function, parameters, return value, and call."
    },
    invalidSyntax: {
      source: `let answer int = ;`,
      note: "Intentionally invalid: this should produce a parser diagnostic.",
      expectedFailure: true
    },
    typeMismatch: {
      source: `let age: int = "twenty";`,
      note: "Intentionally invalid: this should produce a semantic type diagnostic.",
      expectedFailure: true
    }
  };

  const tokenPattern = /"(?:\\.|[^"\\])*"?|[A-Za-z_]\w*|\d+(?:\.\d+)?|&&|\|\||==|!=|<=|>=|[+\-*/%=!<>]|[{}()[\];,:]/g;
  const keywords = new Set(["let", "const", "fn", "if", "else", "while", "return", "print"]);
  const types = new Set(["int", "float", "bool", "string", "void"]);
  const booleans = new Set(["true", "false"]);
  const punctuators = new Set(["{", "}", "(", ")", ";", ":", ","]);
  const operators = new Set(["+", "-", "*", "/", "%", "=", "!", "==", "!=", "<", "<=", ">", ">=", "&&", "||"]);

  let backendConnected = false;
  let requestInProgress = false;
  let lastPayload = null;
  let lastResponseText = "";
  let toastTimer = 0;

  function escapeHtml(value) {
    return value.replace(/[&<>"']/g, character => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
  }

  function updateEditorView() {
    const source = editor.value;
    let highlighted = "";
    let offset = 0;
    for (const match of source.matchAll(tokenPattern)) {
      const token = match[0];
      const index = match.index;
      highlighted += escapeHtml(source.slice(offset, index));
      let tokenClass = "syntax-identifier";
      if (token.startsWith('"')) tokenClass = "syntax-string";
      else if (keywords.has(token)) tokenClass = "syntax-keyword";
      else if (types.has(token)) tokenClass = "syntax-type";
      else if (booleans.has(token)) tokenClass = "syntax-boolean";
      else if (/^\d/.test(token)) tokenClass = "syntax-number";
      else if (operators.has(token)) tokenClass = "syntax-operator";
      else if (punctuators.has(token)) tokenClass = "syntax-punctuation";
      else if (/^\s*\(/.test(source.slice(index + token.length))) tokenClass = "syntax-function";
      highlighted += `<span class="${tokenClass}">${escapeHtml(token)}</span>`;
      offset = index + token.length;
    }
    highlighted += escapeHtml(source.slice(offset));
    highlighter.innerHTML = `${highlighted}${source.endsWith("\n") ? " " : "\n"}`;
    lineNumbers.textContent = Array.from(
      { length: source.split("\n").length },
      (_, index) => index + 1
    ).join("\n");
    document.querySelector("#character-count").textContent = `${source.length.toLocaleString()} chars`;
  }

  function syncEditorScroll() {
    highlighter.parentElement.scrollTop = editor.scrollTop;
    highlighter.parentElement.scrollLeft = editor.scrollLeft;
    lineNumbers.scrollTop = editor.scrollTop;
  }

  function setConnectionState(state, message = "") {
    backendConnected = state === "connected";
    connectionStatus.dataset.state = state;
    connectionLabel.textContent = state === "connected" ? "Connected"
      : state === "checking" ? "Checking backend" : "Disconnected";
    connectionStatus.disabled = state === "checking";
    connectionStatus.setAttribute("aria-label",
      state === "connected" ? "Backend connected. Check connection again."
        : state === "checking" ? "Checking backend connection"
          : "Backend disconnected. Retry connection.");
    connectionAlert.hidden = state !== "disconnected";
    if (state === "disconnected") {
      connectionMessage.textContent = message ||
        `Cannot reach ${apiRoot}. Check that minicc-api is running, config.js has the correct API origin, and CORS allows this page.`;
    }
    updateCompileAvailability();
  }

  function updateCompileAvailability() {
    compileButton.disabled = !backendConnected || requestInProgress;
    analyzeButton.disabled = !backendConnected || requestInProgress;
  }

  function setCompileStatus(state, message) {
    compileStatus.dataset.state = state;
    compileStatus.textContent = message;
  }

  function setToast(message, kind = "success") {
    window.clearTimeout(toastTimer);
    toast.textContent = message;
    toast.dataset.kind = kind;
    toast.hidden = false;
    toastTimer = window.setTimeout(() => { toast.hidden = true; }, 3200);
  }

  function makeEmptyState(title, description) {
    const container = document.createElement("div");
    container.className = "empty-state";
    const icon = document.createElement("span");
    icon.className = "empty-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = "⌁";
    const heading = document.createElement("strong");
    heading.textContent = title;
    const detail = document.createElement("p");
    detail.textContent = description;
    container.append(icon, heading, detail);
    return container;
  }

  function clearResultPanels() {
    document.querySelector("#output-content").replaceChildren(
      makeEmptyState("Your compiler report appears here", "Compile source to inspect results returned by the MiniCC backend.")
    );
    document.querySelector("#tokens-content").replaceChildren(emptyMessage("Compile a program to inspect its tokens."));
    document.querySelector("#ast-content").textContent = "Compile a program to inspect its AST.";
    document.querySelector("#ast-content").classList.add("empty-copy");
    document.querySelector("#semantic-content").textContent = "Compile a program to inspect semantic analysis.";
    document.querySelector("#semantic-content").classList.add("empty-copy");
    document.querySelector("#semantic-status").hidden = true;
    document.querySelector("#ir-content").textContent = "Compile a program to inspect its IR.";
    document.querySelector("#ir-content").classList.add("empty-copy");
    document.querySelector("#c-content").textContent = "Compile a valid program to inspect generated C.";
    document.querySelector("#c-content").classList.add("empty-copy");
    document.querySelector("#diagnostics-content").replaceChildren(emptyMessage("Compile a program to inspect diagnostics."));
    lastPayload = null;
    lastResponseText = "";
    copyOutputButton.disabled = true;
    copyCButton.disabled = true;
  }

  function emptyMessage(message) {
    const paragraph = document.createElement("p");
    paragraph.className = "empty-copy";
    paragraph.textContent = message;
    return paragraph;
  }

  function renderTable(container, headings, rows, className = "") {
    container.replaceChildren();
    if (rows.length === 0) {
      container.append(emptyMessage("MiniCC returned no items for this view."));
      return;
    }
    const wrapper = document.createElement("div");
    wrapper.className = "table-wrap";
    const table = document.createElement("table");
    table.className = `data-table ${className}`.trim();
    const thead = document.createElement("thead");
    const headingRow = document.createElement("tr");
    for (const heading of headings) {
      const cell = document.createElement("th");
      cell.scope = "col";
      cell.textContent = heading;
      headingRow.append(cell);
    }
    thead.append(headingRow);
    const tbody = document.createElement("tbody");
    for (const row of rows) {
      const tableRow = document.createElement("tr");
      for (const value of row) {
        const cell = document.createElement("td");
        cell.textContent = value == null || value === "" ? '""' : String(value);
        tableRow.append(cell);
      }
      tbody.append(tableRow);
    }
    table.append(thead, tbody);
    wrapper.append(table);
    container.append(wrapper);
  }

  function renderDiagnostics(result) {
    const container = document.querySelector("#diagnostics-content");
    const diagnostics = Array.isArray(result.diagnostics) ? result.diagnostics : [];
    if (diagnostics.length > 0) {
      renderTable(container, ["Line", "Column", "Message"],
        diagnostics.map(item => [item.line, item.column, item.message]), "diagnostic-table");
    } else if (result.error) {
      const error = document.createElement("div");
      error.className = "output-card";
      error.dataset.state = "error";
      const heading = document.createElement("h3");
      heading.textContent = result.error.code || "API error";
      const message = document.createElement("p");
      message.textContent = result.error.message || "The API request failed.";
      error.append(heading, message);
      container.replaceChildren(error);
    } else {
      container.replaceChildren(emptyMessage("MiniCC returned no diagnostics."));
    }
  }

  function renderOutput(result) {
    const container = document.querySelector("#output-content");
    const card = document.createElement("article");
    card.className = "output-card";
    card.dataset.state = result.success ? "success" : "error";
    const heading = document.createElement("h3");
    heading.textContent = result.success ? "Compilation succeeded" : "Compilation failed";
    const message = document.createElement("p");
    message.textContent = result.success
      ? "MiniCC generated C code. The program was not executed."
      : "MiniCC returned diagnostics for this source. No generated program was run.";
    card.append(heading, message);

    const facts = document.createElement("div");
    facts.className = "output-facts";
    const values = [
      ["Tokens returned", Array.isArray(result.tokens) ? result.tokens.length : "Unavailable"],
      ["Semantic analysis", result.semantic?.status || "Not run"],
      ["Generated C", result.generated_c == null ? "Not available" : "Available"]
    ];
    for (const [label, value] of values) {
      const fact = document.createElement("div");
      fact.className = "output-fact";
      const factLabel = document.createElement("span");
      factLabel.textContent = label;
      const factValue = document.createElement("strong");
      factValue.textContent = String(value);
      fact.append(factLabel, factValue);
      facts.append(fact);
    }

    const note = document.createElement("p");
    note.className = "output-note";
    note.textContent = "Execution is disabled. This playground only displays results returned by the compiler API.";
    container.replaceChildren(card, facts, note);
  }

  function renderCompilation(result) {
    renderOutput(result);
    const tokenRows = Array.isArray(result.tokens)
      ? result.tokens.map(token => [token.type, token.lexeme, token.line, token.column])
      : [];
    renderTable(document.querySelector("#tokens-content"),
      ["Type", "Lexeme", "Line", "Column"], tokenRows);

    setTextResult("#ast-content", result.ast,
      "The parser did not return an AST for this source.");
    const semanticContainer = document.querySelector("#semantic-content");
    semanticContainer.classList.remove("empty-copy");
    const semantic = result.semantic ?? null;
    semanticContainer.textContent = JSON.stringify(semantic, null, 2);
    const semanticState = semantic?.status || "not_run";
    const semanticBadge = document.querySelector("#semantic-status");
    semanticBadge.dataset.state = semanticState;
    semanticBadge.textContent = `Status: ${semanticState}`;
    semanticBadge.hidden = semantic == null;

    setTextResult("#ir-content", result.ir,
      "IR was not produced because parsing did not complete.");
    setTextResult("#c-content", result.generated_c,
      "No C code was generated for this source.");
    copyCButton.disabled = typeof result.generated_c !== "string";
    renderDiagnostics(result);
    setCompileStatus(result.success ? "success" : "error",
      result.success ? "Compilation succeeded" : "Compilation failed");

    if (typeof result.compiler_version === "string") {
      document.querySelector("#compiler-version").textContent = `MiniCC v${result.compiler_version}`;
    }
    if (typeof result.language_version === "string")
      document.querySelector(".editor-mode").textContent = `MINILANG · LANGUAGE v${result.language_version}`;
  }

  function setTextResult(selector, value, emptyText) {
    const element = document.querySelector(selector);
    element.textContent = value == null ? emptyText : value;
    element.classList.toggle("empty-copy", value == null);
  }

  function renderRequestError(payload, status) {
    const message = payload?.error?.message || `The API request failed with HTTP ${status}.`;
    const code = payload?.error?.code || `HTTP ${status}`;
    const card = document.createElement("article");
    card.className = "output-card";
    card.dataset.state = "error";
    const heading = document.createElement("h3");
    heading.textContent = code;
    const detail = document.createElement("p");
    detail.textContent = message;
    card.append(heading, detail);
    document.querySelector("#output-content").replaceChildren(card);
    const diagnostics = document.querySelector("#diagnostics-content");
    diagnostics.replaceChildren(emptyMessage("This was an API request error, not a compiler diagnostic."));
    setCompileStatus("error", `API request failed · HTTP ${status}`);
    clearNonOutputResultViews();
  }

  function clearNonOutputResultViews() {
    document.querySelector("#tokens-content").replaceChildren(emptyMessage("No compiler result is available for this request."));
    document.querySelector("#semantic-status").hidden = true;
    for (const [selector, message] of [
      ["#ast-content", "No compiler result is available for this request."],
      ["#semantic-content", "No compiler result is available for this request."],
      ["#ir-content", "No compiler result is available for this request."],
      ["#c-content", "No compiler result is available for this request."]
    ]) {
      const element = document.querySelector(selector);
      element.textContent = message;
      element.classList.add("empty-copy");
    }
    copyCButton.disabled = true;
  }

  function selectTab(name) {
    for (const tab of tabs) {
      const selected = tab.dataset.tab === name;
      tab.classList.toggle("is-active", selected);
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
    }
    for (const panel of panels) panel.hidden = panel.id !== `panel-${name}`;
  }

  async function readJsonResponse(response) {
    const text = await response.text();
    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error(`The API returned a non-JSON response (HTTP ${response.status}).`);
    }
    return { response, payload, text };
  }

  async function fetchJson(url, options = {}, timeoutMs = 5000) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { ...options, signal: controller.signal });
      return await readJsonResponse(response);
    } finally {
      window.clearTimeout(timeout);
    }
  }

  async function checkBackend() {
    setConnectionState("checking");
    document.querySelector("#retry-button").disabled = true;
    setCompileStatus("idle", "Checking backend connection");
    try {
      const [healthResult, versionResult] = await Promise.all([
        fetchJson(`${apiRoot}/health`),
        fetchJson(`${apiRoot}/version`)
      ]);
      if (!healthResult.response.ok || !healthResult.payload.available ||
          !versionResult.response.ok || typeof versionResult.payload.compiler_version !== "string" ||
          typeof versionResult.payload.language_version !== "string") {
        throw new Error("The MiniCC health or version response did not match the API contract.");
      }
      document.querySelector("#compiler-version").textContent =
        `MiniCC v${versionResult.payload.compiler_version}`;
      document.querySelector(".editor-mode").textContent =
        `MINILANG · LANGUAGE v${versionResult.payload.language_version}`;
      setConnectionState("connected");
      setCompileStatus("idle", "Ready to compile");
    } catch (error) {
      const detail = error.name === "AbortError"
        ? "The backend check timed out. Start minicc-api and retry."
        : `Could not contact ${apiRoot}. Verify config.js, the API service, and its CORS origin.`;
      setConnectionState("disconnected", detail);
      setCompileStatus("error", "Backend unavailable");
    } finally {
      document.querySelector("#retry-button").disabled = false;
    }
  }

  async function requestCompilation(action) {
    if (!backendConnected || requestInProgress) return;
    requestInProgress = true;
    updateCompileAvailability();
    for (const selector of ["#load-example", "#clear-button", "#reset-button"]) {
      document.querySelector(selector).disabled = true;
    }
    exampleSelect.disabled = true;
    editor.disabled = true;
    const activeButton = action === "analyze" ? analyzeButton : compileButton;
    activeButton.classList.add("is-loading");
    setCompileStatus("working", `${action === "analyze" ? "Analyzing" : "Compiling"} with MiniCC`);
    selectTab("output");

    try {
      const { response, payload, text } = await fetchJson(`${apiRoot}/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source: editor.value })
      }, 20000);
      lastPayload = payload;
      lastResponseText = text;
      copyOutputButton.disabled = false;

      if (!response.ok) {
        clearNonOutputResultViews();
        renderRequestError(payload, response.status);
        return;
      }
      if (!payload || typeof payload.success !== "boolean" ||
          !Array.isArray(payload.diagnostics) || !Array.isArray(payload.tokens)) {
        throw new Error("The API response did not match the documented MiniCC compilation format.");
      }
      renderCompilation(payload);
    } catch (error) {
      lastPayload = null;
      lastResponseText = "";
      copyOutputButton.disabled = true;
      clearResultPanels();
      const timedOut = error.name === "AbortError";
      const unavailable = error instanceof TypeError || timedOut;
      const message = timedOut
        ? "The compile request timed out. Check the API service and try again."
        : error.message || "The API request could not be completed.";
      showStandaloneError(message, unavailable ? "Backend unavailable" : "API response error");
      if (unavailable) setConnectionState("disconnected", message);
    } finally {
      requestInProgress = false;
      editor.disabled = false;
      exampleSelect.disabled = false;
      for (const selector of ["#load-example", "#clear-button", "#reset-button"]) {
        document.querySelector(selector).disabled = false;
      }
      compileButton.classList.remove("is-loading");
      analyzeButton.classList.remove("is-loading");
      updateCompileAvailability();
    }
  }

  function compileSource() {
    return requestCompilation("compile");
  }

  function showStandaloneError(message, title) {
    const card = document.createElement("article");
    card.className = "output-card";
    card.dataset.state = "error";
    const heading = document.createElement("h3");
    heading.textContent = title;
    const detail = document.createElement("p");
    detail.textContent = message;
    card.append(heading, detail);
    document.querySelector("#output-content").replaceChildren(card);
    document.querySelector("#diagnostics-content").replaceChildren(
      emptyMessage("No compiler diagnostic was received.")
    );
    setCompileStatus("error", title);
  }

  async function copyText(text, description) {
    if (typeof text !== "string" || text.length === 0) {
      setToast(`${description} is not available yet.`, "error");
      return;
    }
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard access is unavailable.");
      await navigator.clipboard.writeText(text);
      setToast(`${description} copied to clipboard.`);
    } catch {
      setToast("Clipboard access failed. Check browser permissions and try again.", "error");
    }
  }

  function updateExampleDescription() {
    const description = document.querySelector("#example-description");
    const example = examples[exampleSelect.value];
    description.hidden = !example;
    if (!example) return;
    description.textContent = example.note;
    description.dataset.kind = example.expectedFailure ? "invalid" : "supported";
  }

  editor.addEventListener("input", () => {
    updateEditorView();
    clearResultPanels();
    setCompileStatus("idle", "Source changed · compile to refresh");
  });
  editor.addEventListener("scroll", syncEditorScroll);
  editor.addEventListener("keydown", event => {
    if (event.key === "Tab") {
      event.preventDefault();
      editor.setRangeText("    ", editor.selectionStart, editor.selectionEnd, "end");
      editor.dispatchEvent(new Event("input", { bubbles: true }));
    }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      compileSource();
    }
  });

  compileButton.addEventListener("click", compileSource);
  analyzeButton.addEventListener("click", () => requestCompilation("analyze"));
  document.querySelector("#connection-status").addEventListener("click", checkBackend);
  document.querySelector("#retry-button").addEventListener("click", checkBackend);
  exampleSelect.addEventListener("change", updateExampleDescription);
  loadExampleButton.addEventListener("click", () => {
    const example = examples[exampleSelect.value];
    if (!example) {
      exampleSelect.focus();
      return;
    }
    editor.value = example.source;
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    updateExampleDescription();
    setCompileStatus("idle", "Example loaded · ready to compile");
    editor.focus();
  });
  document.querySelector("#clear-button").addEventListener("click", () => {
    editor.value = "";
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector("#example-description").hidden = true;
    exampleSelect.value = "";
    editor.focus();
  });
  document.querySelector("#reset-button").addEventListener("click", () => {
    editor.value = starterSource;
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector("#example-description").hidden = true;
    exampleSelect.value = "";
    setCompileStatus("idle", "Editor reset · ready to compile");
    selectTab("output");
    editor.focus();
  });
  copyOutputButton.addEventListener("click", () =>
    copyText(lastResponseText, "Compiler output"));
  copyCButton.addEventListener("click", () =>
    copyText(lastPayload?.generated_c, "Generated C"));

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => selectTab(tab.dataset.tab));
    tab.addEventListener("keydown", event => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const step = event.key === "ArrowRight" ? 1 : -1;
      const next = tabs[(index + step + tabs.length) % tabs.length];
      selectTab(next.dataset.tab);
      next.focus();
    });
  });

  updateEditorView();
  selectTab("output");
  checkBackend();
})();
