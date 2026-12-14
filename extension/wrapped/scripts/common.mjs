// Claude Wrapped: helpers shared by the Claude Code scanner and the claude.ai chat export reader.

export const GAP_CAP_MS = 10 * 60 * 1000; // idle gaps longer than this do not count as active time

// Use-case "genres", scored from the first prompts of each session or chat.
// The text is lowercased and stripped of accents before matching, so Portuguese keywords are written without accents.
export const OTHER_CATEGORY = 'Todo o resto';
export const CATEGORIES = [
  ['Criando apps e sites', /\b(build|app|website|site|landing page|component|frontend|front-end|react|next\.?js|ui|page|feature|implement|dashboard|game|prototype|mvp|extension|criar|crie|cria|construir|construa|tela|telas|pagina|paginas|componente|componentes|aplicativo|funcionalidade|implementar|implemente|implementa|jogo|prototipo|painel|formulario)\b/g],
  ['Corrigindo bugs', /\b(bug|bugs|error|errors|fix|fixing|broken|crash|crashing|failing|fails|doesn'?t work|not working|issue|traceback|exception|stack trace|debug|erro|erros|corrigir|corrija|corrige|consertar|conserte|conserta|quebrado|quebrada|quebrou|falha|falhando|falhou|nao funciona|nao esta funcionando|travando|travou|problema|depurar)\b/g],
  ['Automação e agentes', /\b(automate|automation|workflow|n8n|zapier|make\.com|agent|agents|cron|schedule|scheduled|webhook|integration|mcp|pipeline|bot|scrape|scraper|automatizar|automatize|automacao|fluxo|agente|agentes|agendar|agendamento|integracao|integrar|robo)\b/g],
  ['Escrita e conteúdo', /\b(write|writing|rewrite|script|post|linkedin|email|copy|blog|article|caption|newsletter|youtube|outline|tweet|thread|hook|title|description|proposal|escrever|escreva|reescrever|reescreva|roteiro|texto|redigir|redija|artigo|legenda|titulo|descricao|proposta)\b/g],
  ['Dados e análise', /\b(data|analy[sz]e|analysis|csv|spreadsheet|sheet|excel|chart|report|metrics|sql|database|numbers|stats|dashboard|forecast|dados|analisar|analise|planilha|grafico|relatorio|metricas|banco de dados|numeros|estatisticas|previsao)\b/g],
  ['Pesquisa e aprendizado', /\b(research|explain|what is|how does|how do|learn|compare|summari[sz]e|understand|teach|why does|find out|pesquisar|pesquise|pesquisa|explique|explica|explicar|o que e|como funciona|como faco|aprender|comparar|resumir|resuma|entender|ensinar|ensine|por que)\b/g],
  ['Design e mídia', /\b(design|logo|thumbnail|image|images|video|animation|animate|color|font|style|brand|branding|figma|render|edit|photo|music|imagem|imagens|animacao|animar|cor|cores|fonte|estilo|marca|foto|musica|editar)\b/g],
  ['DevOps e configuração', /\b(deploy|deployment|install|setup|set up|config|configure|server|docker|git|github|vercel|netlify|env|ssh|vps|aws|domain|dns|ci|implantar|instalar|instale|instalacao|configurar|configuracao|servidor|dominio|subir|publicar)\b/g],
  ['Refatoração e faxina', /\b(refactor|clean ?up|organi[sz]e|rename|simplify|restructure|reorgani[sz]e|migrate|migration|tidy|refatorar|refatore|refatoracao|limpar|organizar|renomear|renomeie|simplificar|simplifique|reestruturar|migrar|migracao)\b/g],
  ['Testes e revisão', /\b(test|tests|testing|review|audit|verify|check|qa|lint|coverage|teste|testes|testar|revisar|revise|revisao|auditar|auditoria|verificar|verifique|checar|cobertura)\b/g],
];

// Lowercase and drop accents so \b-based regexes work for Portuguese words.
const plain = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export function categorize(text) {
  if (!text) return OTHER_CATEGORY;
  const t = plain(text);
  let cat = null, best = 0;
  for (const [name, re] of CATEGORIES) { const m = t.match(re); if (m && m.length > best) { best = m.length; cat = name; } }
  return cat || OTHER_CATEGORY;
}

export const pad = n => (n < 10 ? '0' + n : '' + n);
export const dayKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const inc = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };

export function wordCount(s) {
  let n = 0, inWord = false;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const ws = c === 32 || c === 10 || c === 9 || c === 13;
    if (!ws && !inWord) { n++; inWord = true; } else if (ws) inWord = false;
  }
  return n;
}

export function newAgg() {
  return {
    files: 0, bytes: 0, subagentFiles: 0,
    models: {},               // model -> { msgs, input, output, cacheRead, cacheWrite }
    tools: {}, skills: {}, slash: {}, mcp: {}, agentTypes: {}, langs: {},
    hours: new Array(24).fill(0), weekdays: new Array(7).fill(0),
    days: {},                 // YYYY-MM-DD -> { prompts, msgs, minutes, tokens, sessions }
    sessions: [],
    prompts: 0, promptWords: 0, slashPrompts: 0,
    please: 0, thanks: 0, sorry: 0, swears: 0, pushback: 0, allCaps: 0, questions: 0, wow: 0,
    interrupts: 0, absolutelyRight: 0, greatQuestion: 0, claudeWords: 0, assistantTurns: 0,
    gitCommits: 0, gitPushes: 0, webSearches: 0, webFetches: 0, subagentsSpawned: 0, todoUpdates: 0,
    linesWritten: 0, filesTouched: 0,
    entrypoints: {}, versions: {},
    firstPrompt: null, longestPrompt: null,
  };
}

// Counts one human prompt into the aggregate: words, the receipts, questions, and ALL CAPS.
// Returns the prompt's word count.
export function scorePrompt(A, prompt) {
  const words = wordCount(prompt);
  A.promptWords += words;
  const low = plain(prompt);
  if (/\b(please|pls|plz|por favor|pfv|pf|porfa|porfavor)\b/.test(low)) A.please++;
  if (/\b(thank you|thanks|thx|ty|appreciate it|obrigad[oa]|brigad[oa]|valeu|vlw|agradeco)\b/.test(low)) A.thanks++;
  if (/\b(sorry|my bad|apologies|desculpa|desculpe|foi mal|perdao)\b/.test(low)) A.sorry++;
  if (/\b(wtf|wth|ffs|fuck\w*|shit\w*|damn\w*|goddamn|ugh+|bruh|porra|caralho|merda|pqp|puta|vsf|vtnc|fdp|cacete|aff+)\b/.test(low)) A.swears++;
  if (/\b(that'?s wrong|still (not|broken|doesn'?t|isn'?t)|not what i (asked|wanted)|doesn'?t work|try again|you broke|nope|ta errado|esta errado|ainda nao (funciona|deu certo)|continua (quebrado|errado|dando erro)|nao funciona|nao era isso|nao foi isso que|tenta de novo|tente novamente|voce quebrou)\b/.test(low)) A.pushback++;
  if (/\b(wow|amazing|incredible|perfect|beautiful|love it|nailed it|awesome|insane|uau|incrivel|perfeito|perfeita|sensacional|show de bola|mandou bem|arrasou|ficou lindo|ficou otimo|top demais)\b/.test(low)) A.wow++;
  if (prompt.includes('?')) A.questions++;
  const letters = prompt.replace(/[^A-Za-z]/g, '');
  if (letters.length >= 12 && letters.replace(/[^A-Z]/g, '').length / letters.length > 0.75) A.allCaps++;
  return words;
}

// Counts one Claude reply's text: words and the catchphrases.
export function scoreReply(A, text) {
  A.claudeWords += wordCount(text);
  // Replies can be long, so match accents directly instead of normalizing the whole text.
  if (/absolutely right|toda (a )?raz[aã]o|absolutamente cert[oa]/i.test(text)) A.absolutelyRight++;
  if (/great question|([óo]tima|excelente|boa) pergunta/i.test(text)) A.greatQuestion++;
}
