/* editor.js
   - Supports voice dictation + edit commands
   - New color command format: "make <word> <color>" (applies to all whole-word occurrences, case-insensitive)
   - Stacking behavior: multiple commands can apply to same word.
   - Save as .html preserves styles (writes a minimal HTML file with inline styles/classes).
*/

/* ---------- helpers ---------- */
function escapeRegExp(s){ return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/*
  wrapMatchesInElement(root, rawTarget, createSpanFn)
  - Matches whole words for single-token target OR phrase for multi-token target.
  - Walks text nodes and existing data-voice spans to carefully replace matched text with spans.
  - Ensures stacking: when replacing inside an existing data-voice span, the new span inherits previous classes/styles.
*/
function wrapMatchesInElement(root, rawTarget, createSpanFn){
  if(!rawTarget) return;
  let target = rawTarget.trim().replace(/^[\s\.,;:!?"'()-]+|[\s\.,;:!?"'()-]+$/g, '');
  if(!target) return;

  const escaped = escapeRegExp(target);
  const useWordBoundary = /^\w+$/.test(target); // single token -> use word boundaries
  const regex = useWordBoundary ? new RegExp(`\\b${escaped}\\b`, 'gi') : new RegExp(escaped, 'gi');

  // collect text nodes and top-level data-voice spans
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null, false);
  const nodesToProcess = new Map();
  let node;
  while(node = walker.nextNode()){
    if(!node.nodeValue || !node.nodeValue.trim()) continue;
    const parentSpan = node.parentElement && node.parentElement.closest('[data-voice="true"]');
    if(parentSpan){
      if(!nodesToProcess.has(parentSpan)) nodesToProcess.set(parentSpan, { type:'span', el: parentSpan });
    } else {
      nodesToProcess.set(node, { type:'text', node });
    }
  }

  for(const item of nodesToProcess.values()){
    if(item.type === 'text'){
      const txtNode = item.node;
      const text = txtNode.nodeValue;
      regex.lastIndex = 0;
      let match;
      let lastIndex = 0;
      const frag = document.createDocumentFragment();
      let any = false;
      while((match = regex.exec(text)) !== null){
        any = true;
        if(match.index > lastIndex) frag.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
        const newSpan = createSpanFn(match[0]);
        newSpan.setAttribute('data-voice','true');
        frag.appendChild(newSpan);
        lastIndex = regex.lastIndex;
      }
      if(any){
        if(lastIndex < text.length) frag.appendChild(document.createTextNode(text.slice(lastIndex)));
        txtNode.parentNode.replaceChild(frag, txtNode);
      }
    } else {
      // we are inside an existing data-voice span; split and reconstruct
      const span = item.el;
      const existingClass = span.className || '';
      const existingStyle = span.getAttribute('style') || '';
      const fullText = span.textContent || '';
      regex.lastIndex = 0;
      let match;
      let lastIndex = 0;
      const frag = document.createDocumentFragment();
      let any = false;
      while((match = regex.exec(fullText)) !== null){
        any = true;
        if(match.index > lastIndex) frag.appendChild(document.createTextNode(fullText.slice(lastIndex, match.index)));
        const created = createSpanFn(match[0]);
        created.setAttribute('data-voice','true');
        // copy previous classes and inline styles so stacking preserves earlier styling
        if(existingClass){
          existingClass.trim().split(/\s+/).forEach(c => { if(c) created.classList.add(c); });
        }
        if(existingStyle){
          const prev = created.getAttribute('style') || '';
          created.setAttribute('style', (prev ? prev + ';' : '') + existingStyle);
        }
        frag.appendChild(created);
        lastIndex = regex.lastIndex;
      }
      if(any){
        if(lastIndex < fullText.length) frag.appendChild(document.createTextNode(fullText.slice(lastIndex)));
        span.parentNode.replaceChild(frag, span);
      }
    }
  }
}

/* ---------- Manual editor ---------- */
const manualEditor = document.getElementById('manual-text');
function formatManual(cmd){ document.execCommand(cmd, false, null); manualEditor.focus(); }
function changeColor(){ const c = prompt("Enter color name or hex code (e.g. red or #ff5733):"); if(c) document.execCommand('foreColor', false, c); manualEditor.focus(); }
manualEditor.addEventListener('paste', e => {
  e.preventDefault();
  const text = (e.clipboardData || window.clipboardData).getData('text/plain');
  document.execCommand('insertText', false, text);
});

/* manual formatting dropdowns */
const fontSizeSelect = document.getElementById('font-size-select');
const fontFamilySelect = document.getElementById('font-family-select');

function applyStyleToSelectionOrEditor(styleObj, editorEl){
  const sel = window.getSelection();
  if(sel && sel.rangeCount > 0 && !sel.isCollapsed){
    const range = sel.getRangeAt(0);
    if(editorEl.contains(range.commonAncestorContainer)){
      const span = document.createElement('span');
      for(const k in styleObj) span.style[k] = styleObj[k];
      const frag = range.extractContents();
      span.appendChild(frag);
      range.insertNode(span);
      sel.removeAllRanges();
      const newRange = document.createRange();
      newRange.setStartAfter(span);
      sel.addRange(newRange);
      editorEl.focus();
      return;
    }
  }
  for(const k in styleObj) editorEl.style[k] = styleObj[k];
  editorEl.focus();
}

fontSizeSelect && fontSizeSelect.addEventListener('change', ()=>{ const v = fontSizeSelect.value; if(v) applyStyleToSelectionOrEditor({ fontSize: v + 'px' }, manualEditor); });
fontFamilySelect && fontFamilySelect.addEventListener('change', ()=>{ const f = fontFamilySelect.value; if(f) applyStyleToSelectionOrEditor({ fontFamily: f }, manualEditor); });

/* ---------- Save as .txt and .html for manual ---------- */
function saveManualText(){
  const content = manualEditor.innerText.trim();
  if(!content){ alert("Manual editor is empty."); return; }
  const filename = prompt("Enter file name to save:", "ManualText");
  if(!filename) return;
  const blob = new Blob([content], { type:'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename + '.txt'; document.body.appendChild(a); a.click();
  URL.revokeObjectURL(url); a.remove();
}

/* Save as .html: create a small HTML document that contains the editor's innerHTML.
   It writes minimal CSS for .bold and .underline so opened file renders same.
*/
function saveManualAsHTML(){
  const htmlContent = manualEditor.innerHTML.trim();
  if(!htmlContent){ alert("Manual editor is empty."); return; }
  const filename = prompt("Enter file name to save:", "ManualContent");
  if(!filename) return;
  const doc = buildMinimalHTML(htmlContent);
  const blob = new Blob([doc], { type: 'text/html' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename + '.html'; document.body.appendChild(a); a.click();
  URL.revokeObjectURL(url); a.remove();
}

/* ---------- Voice dictation & command code ---------- */
const voiceEditor = document.getElementById('voice-text');
const micBtn = document.getElementById('mic-btn');
const completedBtn = document.getElementById('completed-btn');
const startEditContainer = document.getElementById('start-edit-container');
const startEditBtn = document.getElementById('start-edit-btn');
const voiceEditPanel = document.getElementById('voice-edit-panel');
const voiceTextDisplay = document.getElementById('voice-text-display');
const commandMicBtn = document.getElementById('command-mic-btn');
const commandFeedback = document.getElementById('command-feedback');

let recognition = null, commandRecognition = null;
let isMicOn = false, isCommandMicOn = false, editingMode = false;
let finalTranscript = "";

function clearVoiceEditor(){
  voiceEditor.innerText = "";
  voiceTextDisplay.innerHTML = "";
  finalTranscript = "";
  commandFeedback.textContent = "🎧 Waiting for command...";
}

/* dictation recognition */
if('webkitSpeechRecognition' in window || 'SpeechRecognition' in window){
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  recognition = new SR();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.lang = 'en-US';

  recognition.onresult = function(event){
    let interim = "";
    for(let i = event.resultIndex; i < event.results.length; i++){
      const t = event.results[i][0].transcript;
      if(event.results[i].isFinal) finalTranscript += t.trim() + " ";
      else interim += t;
    }
    voiceEditor.innerText = (finalTranscript + interim).trim();
  };

  recognition.onerror = function(e){ console.warn("Recognition error", e); };
}

micBtn && micBtn.addEventListener('click', ()=> {
  if(!recognition) return alert("Speech Recognition not supported in this browser.");
  if(!isMicOn){
    recognition.start();
    isMicOn = true; micBtn.classList.add('active'); micBtn.textContent = '⏹️';
  } else {
    recognition.stop();
    isMicOn=false; micBtn.classList.remove('active'); micBtn.textContent = '🎤';
  }
});

completedBtn && completedBtn.addEventListener('click', ()=> {
  startEditContainer.style.display = 'block';
  startEditContainer.scrollIntoView({ behavior:'smooth' });
});

startEditBtn && startEditBtn.addEventListener('click', ()=> {
  editingMode = true;
  voiceTextDisplay.innerText = finalTranscript.trim();
  voiceEditPanel.classList.add('active');
  voiceTextDisplay.focus();
  commandMicBtn.disabled = false;
  commandFeedback.textContent = "🎧 Ready for command.";
});

/* create a simple span for stacking */
function createStackingSpan(matchedText){
  const span = document.createElement('span');
  span.textContent = matchedText;
  return span;
}

/* ---------- New command parser
   - "make <word> <color>" => color word (word is single token), apply to ALL whole-word occurrences (case-insensitive)
   - "bold <phrase>" / "underline <phrase>" (phrase may be multiword)
   - "change fontsize to <number>" / "change fontstyle to <name>"
*/
function applyCommand(raw){
  if(!editingMode || !raw) return;
  const heard = raw.trim();
  const cmd = heard.toLowerCase().trim();
  commandFeedback.textContent = "Heard: " + heard;

  // 1) new make <word> <color>  (word single token)
  let m = cmd.match(/^make\s+(\w+)\s+([#\w-]+)$/i);
  if(m){
    const word = m[1].trim();
    const color = m[2].trim();
    // apply to all whole-word occurrences (case-insensitive)
    wrapMatchesInElement(voiceTextDisplay, word, t=>{
      const el = createStackingSpan(t);
      // set color inline; if user used a color name or hex it will be applied
      el.style.color = color;
      return el;
    });
    commandFeedback.textContent = `✅ Made "${word}" → ${color}`;
    return;
  }

  // 2) color <color> <phrase> (kept for backward compatibility if needed)
  m = cmd.match(/^color\s+([#\w-]+)\s+(.+)$/i);
  if(m){
    const color = m[1].trim();
    const target = m[2].trim();
    wrapMatchesInElement(voiceTextDisplay, target, t=>{
      const el = createStackingSpan(t);
      el.style.color = color;
      return el;
    });
    commandFeedback.textContent = `✅ Colored "${target}" → ${color}`;
    return;
  }

  // 3) bold <phrase>
  m = cmd.match(/^(?:bold|make bold|make)\s+(.+?)$/i);
  if(m){
    const target = m[1].trim();
    wrapMatchesInElement(voiceTextDisplay, target, t=>{
      const el = createStackingSpan(t);
      el.classList.add('bold');
      return el;
    });
    commandFeedback.textContent = `✅ Bolded "${target}"`;
    return;
  }

  // 4) underline <phrase>
  m = cmd.match(/^(?:underline|make underlined|make under|make)\s+(.+?)$/i);
  if(m){
    const target = m[1].trim();
    wrapMatchesInElement(voiceTextDisplay, target, t=>{
      const el = createStackingSpan(t);
      el.classList.add('underline');
      return el;
    });
    commandFeedback.textContent = `✅ Underlined "${target}"`;
    return;
  }

  // 5) change fontsize to <number>
  m = cmd.match(/^(?:change|set)\s+(?:fontsize|font\s*size)\s+to\s+(\d+)(?:px)?$/i);
  if(m){
    const size = m[1] + 'px';
    voiceTextDisplay.style.fontSize = size;
    commandFeedback.textContent = `✅ Font size set to ${size}`;
    return;
  }

  // 6) change fontstyle to <name>
  m = cmd.match(/^(?:change|set)\s+(?:fontstyle|font\s*style)\s+to\s+(.+)$/i);
  if(m){
    const fontName = m[1].trim();
    voiceTextDisplay.style.fontFamily = fontName;
    commandFeedback.textContent = `✅ Font family set to ${fontName}`;
    return;
  }

  commandFeedback.textContent = "❌ Command not recognized";
}

/* command recognition */
if('webkitSpeechRecognition' in window || 'SpeechRecognition' in window){
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  commandRecognition = new SR();
  commandRecognition.continuous = true;
  commandRecognition.interimResults = true;
  commandRecognition.lang = 'en-US';

  commandRecognition.onresult = function(event){
    for(let i = event.resultIndex; i < event.results.length; i++){
      const t = event.results[i][0].transcript;
      // apply each partial/final result; wrapMatches is idempotent and safe
      applyCommand(t);
    }
  };

  commandRecognition.onerror = function(e){ console.warn("Command recognition error", e); };
}

commandMicBtn && commandMicBtn.addEventListener('click', ()=>{
  if(!editingMode){ alert("Click 'Start Editing' first."); return; }
  if(!commandRecognition) return alert("Speech Recognition not supported in this browser.");
  if(!isCommandMicOn){
    commandRecognition.start();
    isCommandMicOn = true;
    commandMicBtn.classList.add('active'); commandMicBtn.textContent = '⏹️';
    commandFeedback.textContent = "🎧 Listening for commands...";
  } else {
    commandRecognition.stop();
    isCommandMicOn = false;
    commandMicBtn.classList.remove('active'); commandMicBtn.textContent = '🎤';
    commandFeedback.textContent = '⏹️ Stopped';
  }
});

/* ---------- Save voice edited content ---------- */
function saveVoiceEditedText(){
  const text = voiceTextDisplay.innerText.trim();
  if(!text){ alert("Nothing to save in voice edited area."); return; }
  const filename = prompt("Enter file name to save:", "VoiceEditedText");
  if(!filename) return;
  const blob = new Blob([text], { type:"text/plain" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename + '.txt'; document.body.appendChild(a); a.click();
  URL.revokeObjectURL(url); a.remove();
}

/* Save voice edited content as HTML (rendered content only)
   We embed a minimal CSS for .bold and .underline so styling persists.
*/
function saveVoiceAsHTML(){
  const htmlContent = voiceTextDisplay.innerHTML.trim();
  if(!htmlContent){ alert("Nothing to save in voice edited area."); return; }
  const filename = prompt("Enter file name to save:", "VoiceEditedContent");
  if(!filename) return;
  const doc = buildMinimalHTML(htmlContent);
  const blob = new Blob([doc], { type:'text/html' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename + '.html'; document.body.appendChild(a); a.click();
  URL.revokeObjectURL(url); a.remove();
}

/* ---------- helper to make a minimal HTML wrapper so opened file renders same */
function buildMinimalHTML(innerHTML){
  const css = `
    body{ background:#fff; color:#000; font-family:Arial, sans-serif; padding:20px; }
    .bold{ font-weight:700; }
    .underline{ text-decoration:underline; text-decoration-thickness:2px; text-underline-offset:3px; }
  `;
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>Saved Content</title>
<style>${css}</style>
</head>
<body>${innerHTML}</body>
</html>`;
}