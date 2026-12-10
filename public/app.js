// Demo chat page. All text from the server is written with textContent (never innerHTML).
(() => {
  const personaSelect = document.getElementById("persona");
  const seesEl = document.getElementById("sees");
  const groupsEl = document.getElementById("groups");
  const messagesEl = document.getElementById("messages");
  const emptyEl = document.getElementById("empty");
  const form = document.getElementById("form");
  const input = document.getElementById("input");
  const sendBtn = document.getElementById("send");

  let personas = [];
  let pending = false;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  const current = () => personas.find((p) => p.id === personaSelect.value);

  function setPending(value) {
    pending = value;
    sendBtn.disabled = value;
    input.disabled = value;
    groupsEl.querySelectorAll("button").forEach((b) => (b.disabled = value));
  }

  function scrollToEnd() {
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function addDivider(text) {
    emptyEl.remove();
    messagesEl.appendChild(el("div", "divider", text));
    scrollToEnd();
  }

  function renderPersona() {
    const p = current();
    seesEl.textContent = p.sees;
    groupsEl.replaceChildren();
    for (const group of p.groups) {
      groupsEl.appendChild(el("div", "group-title", group.title));
      for (const q of group.questions) {
        const btn = el("button", "question", q);
        btn.type = "button";
        btn.addEventListener("click", () => ask(q));
        groupsEl.appendChild(btn);
      }
    }
  }

  function addMessage(kind, who, text) {
    emptyEl.remove();
    const box = el("div", `msg ${kind}`);
    box.appendChild(el("div", "who", who));
    const body = el("div", "text", text);
    box.appendChild(body);
    messagesEl.appendChild(box);
    scrollToEnd();
    return { box, body };
  }

  function badge(kind, text) {
    return el("span", `badge ${kind}`, text);
  }

  function renderReply(msg, status, data, ms) {
    msg.box.classList.remove("pending");
    const meta = el("div", "meta");

    if (status === 200 && data && typeof data.answer === "string") {
      msg.body.textContent = data.answer;
      if (data.found) {
        meta.appendChild(badge("ok", "answered"));
        for (const c of data.citations || []) {
          meta.appendChild(el("span", "chip", `${c.title} · ${c.section} · v${c.version}`));
        }
      } else {
        meta.appendChild(badge("none", "I don't know"));
      }
    } else if (status === 401) {
      msg.body.textContent = "Request rejected: this key is missing, invalid or revoked.";
      meta.appendChild(badge("bad", "401 unauthorized"));
    } else if (status === 503) {
      msg.body.textContent = "The assistant is temporarily unavailable (LLM backend). Please try again.";
      meta.appendChild(badge("bad", `${status} unavailable`));
    } else {
      msg.body.textContent = "Something went wrong while asking the question.";
      meta.appendChild(badge("bad", `HTTP ${status}`));
    }
    meta.appendChild(el("span", "time", `${(ms / 1000).toFixed(1)} s`));
    msg.box.appendChild(meta);
    scrollToEnd();
  }

  async function ask(question) {
    const text = (question || "").trim();
    if (!text || pending) return;
    const persona = current();
    setPending(true);
    addMessage("user", persona.label, text);
    const reply = addMessage("assistant pending", "Assistant", "Thinking...");
    const started = performance.now();
    try {
      const res = await fetch("/demo/ask", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ persona: persona.id, question: text }),
      });
      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }
      renderReply(reply, res.status, data, performance.now() - started);
    } catch {
      renderReply(reply, 0, null, performance.now() - started);
    } finally {
      setPending(false);
      input.focus();
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const q = input.value;
    input.value = "";
    ask(q);
  });

  personaSelect.addEventListener("change", () => {
    renderPersona();
    addDivider(`Now asking as ${current().label}`);
  });

  async function init() {
    const res = await fetch("/demo/config");
    const data = await res.json();
    personas = data.personas;
    for (const p of personas) {
      const opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent = p.label;
      personaSelect.appendChild(opt);
    }
    renderPersona();
  }

  init().catch(() => {
    emptyEl.textContent = "Could not load the demo configuration. Is DEMO_UI=1 set?";
  });
})();
