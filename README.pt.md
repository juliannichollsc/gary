<h1 align="center">GARY 🐾</h1>

<p align="center">
  <img src="docs/assets/gary-hero.png" alt="GARY — seu copiloto que caça vagas" width="820">
</p>

> **G**uided **A**pplication & **R**ole **Y**ield — seu copiloto de desktop open source que caça, avalia, personaliza e ajuda você a se candidatar a vagas. Batizado com o nome de um pet de verdade.

[English](README.md) · [Español](README.es.md) · **Português** · [Deutsch](README.de.md) · [中文](README.zh.md)

---

## 🐾 Em palavras simples — o que é o GARY?

**O GARY é um app de desktop gratuito que ajuda você a encontrar emprego com muito menos trabalho manual.**

Você fornece seu CV uma única vez. A partir daí, o GARY faz por você a parte tediosa da busca:

- 🔎 **Busca** em vários portais de vagas ao mesmo tempo.
- ✅ **Verifica quais vagas realmente combinam com você** — lê a descrição real do cargo, não só o título.
- ✍️ **Personaliza seu CV para cada vaga** para você se candidatar com a melhor versão possível.
- 📋 **Preenche os formulários de candidatura** até o último passo… **e então para.**

**O botão "Enviar" é sempre você quem aperta.** O GARY nunca envia uma candidatura por você nem resolve um captcha — a decisão final, e o clique final, são sempre seus. Ele foi feito para *auxiliar* sua busca: menos vagas, porém mais alinhadas, muito menos copiar e colar, e você mantém o controle.

Você conversa com o GARY em linguagem natural, e ele trabalha em silêncio, em segundo plano, no seu próprio computador.

## ✨ Novidades da 0.1.9

- **As buscas grandes se dividem em até 3 terminais.** Peça uma busca *Completa* e o GARY abre mais chats por blocos de conexões — o bloco principal no primeiro e "Mais conexões" por região nos outros —, cada um com seu próprio agente. O GARY ajusta a divisão ao seu computador e reabre um terminal se você fechá-lo por engano.
- **Um só mapa de vagas e uma só linha de métricas**, mesmo com vários terminais; nada se perde quando dois escrevem ao mesmo tempo.
- **Os tokens são medidos, não estimados.** Cada busca registra os tokens reais de todos os seus terminais.
- **Vagas antigas expiram.** Uma vaga pendente com mais de 7 dias é ocultada no início e no fim de cada busca (exceto as das páginas de carreira das empresas).
- **Mais rápido e leve:** os alertas do Gmail são lidos por dia com cache, o agente analisa resumos compactos em vez de arquivos inteiros e as perguntas repetidas dos formulários são respondidas pelo seu perfil antes de pausarem.
- **Seu estilo:** 13 paletas de cores (escura e clara), 20 aberturas animadas do husky escolhidas ao acaso e um modo opcional "husky nos avisos" (por padrão, ícones simples).
- **Seu idioma:** a IA que você iniciar no terminal (Claude, Gemini, OpenCode, Codex…) responde no idioma da interface do GARY.

## ⬇️ Baixar e instalar (sem programar)

Não é desenvolvedor? Você não compila nada. Acesse a **[página de Releases](https://github.com/juliannichollsc/gary/releases/latest)**, baixe `GARY_x.y.z_x64-setup.exe` e dê dois cliques. Por enquanto **apenas Windows**.

> No primeiro início o Windows pode mostrar *"O Windows protegeu o seu PC"* (o instalador ainda não é assinado) — clique em **Mais informações → Executar assim mesmo**.

---

## 🎬 Tour guiado — como o GARY funciona

É o mesmo passo a passo que o app mostra no botão **Tutorial**, no canto superior direito. As capturas são da interface em espanhol; o app vem em 5 idiomas.

### 1. Conecte suas fontes
Gmail, LinkedIn, Indeed, GetOnBoard, Himalayas, Computrabajo… Você faz login **uma vez** no navegador de automação isolado do GARY (nunca o seu pessoal). O GARY só usa as sessões que **você** logou e verificou aqui.

<p align="center"><img src="docs/assets/screenshots/connections.png" alt="Painel de conexões" width="280"></p>

### 2. Onboarding — você dá o seu contexto (uma única vez)
Envia seu CV → o GARY o ingere no seu notebook do NotebookLM → ele faz as poucas perguntas que toda candidatura repete (localização, modalidade, salário desejado, contato). Daí em diante essas respostas são reutilizadas sozinhas, e qualquer pergunta *nova* de um site é feita uma vez no chat e lembrada para sempre.

<p align="center"><img src="docs/assets/screenshots/onboarding-questions.png" alt="Onboarding — perguntas típicas" width="620"></p>

### 3. Seu mapa de papéis
O GARY lê seu CV e deriva as **famílias de cargos** às quais você realmente pode se candidatar, com a stack de cada uma. Você pode adicionar ou remover qualquer tag — é esse mapa que depois pontua cada vaga.

<p align="center"><img src="docs/assets/screenshots/onboarding-role-map.png" alt="Onboarding — mapa de papéis" width="820"></p>

### 4. O mapa de vagas — o coração do GARY
Você pede uma busca no chat e o GARY varre todas as fontes conectadas, lê a **descrição real** de cada vaga e deixa aqui só as sobreviventes: empresa, cargo, canal, um **score de aderência 0–5**, status e *por que* encaixa (região, stack, remuneração, red flags). Filtre por fonte, por status ou por score mínimo. **Preparar candidatura** leva até o último passo — e para: o aviso *"GARY no envía — el click final es tuyo"* está sempre lá.

<p align="center"><img src="docs/assets/screenshots/offers-map.png" alt="Mapa de vagas" width="900"></p>

### 5. Métricas
Cada hunt fica registrado: modelo usado, tokens gastos, quantas vagas foram encontradas versus quantas eram **de fato** para o seu perfil, e de qual fonte vieram — para você ver quais portais valem seu tempo.

<p align="center"><img src="docs/assets/screenshots/metrics.png" alt="Métricas" width="900"></p>

### 6. Configurações
Atualize seu CV (ele é re-ingerido no NotebookLM), inicie/pare o navegador de automação, ajuste quantas fontes rodam em paralelo conforme sua máquina e troque o idioma da interface.

<p align="center"><img src="docs/assets/screenshots/settings.png" alt="Configurações" width="900"></p>

---

## 🔌 Conexões e canais

O GARY só mapeia os sites **em que você entrou** em *Conexões*: nunca faz login por você, e um site sem sessão é simplesmente pulado.

| Bloco | Sites |
|---|---|
| **Conexões principais** | LinkedIn · Gmail (alertas de vagas de qualquer site) · Indeed · GetOnBoard · Himalayas · Computrabajo · Dice · Hireline · Glassdoor · Dover |
| **Mais conexões · Global** | Torre · Wellfound · Welcome to the Jungle · Tecla · VanHack |
| **Mais conexões · América Latina** | OCC Mundial · Bumeran · Laborum · Catho · Magneto · ZonaJobs · Multitrabajos · Chiletrabajos · Trabajando · InfoJobs Brasil |
| **Mais conexões · América Central, América do Norte, Europa, Ásia-Pacífico** | Konzerta · Tecoloco · ZipRecruiter · InfoJobs · StepStone · SEEK · Naukri |
| **Sem login** | Quadros ATS de milhares de empresas e bolsas públicas (só título, zero tokens de IA) · **Web**: vagas publicadas nas próprias páginas de carreira das empresas, encontradas pela sua IA na sessão · **Web local**: candidaturas espontâneas por e-mail a empregadores da sua cidade (sob pedido, com limite diário) |

Candidatar-se continua sendo com você: o GARY preenche os formulários até o último passo e para. As únicas exceções aprovadas que enviam sozinhas são as candidaturas dentro do Computrabajo, Dice e Hireline e os e-mails do Web local (metade enviada, metade em rascunhos; nunca o mesmo empregador duas vezes em 3 meses).

## 🧪 Beta

- **Mais conexões**: a maioria é verificada com uma regra genérica até que seu primeiro login mapeie a sessão (Torre, Wellfound, Magneto e Welcome to the Jungle já estão mapeadas). Tecla e VanHack só abrem a vaga para você.
- **Terminais em paralelo**: novos nesta versão; testados ao vivo com três terminais e ainda em ajuste.
- O envio de e-mails do **Web local** e o modo **husky nos avisos**.

## 🗺️ Próximos passos

- **Perfis temporários** para amigos e família: contexto próprio no NotebookLM, arquivos e abas isolados e exclusão com um clique; nunca se candidata com as suas contas.
- **Tipo de emprego** no seu perfil (tempo integral, meio período, freelance) com filtros por site e fontes freelance gratuitas (só mapear).
- Testes ao vivo pendentes de algumas fontes (busca do Indeed com sessão, mais bolsas internacionais) antes de saírem do beta.
- Design de todas as telas no arquivo do Pencil e relatórios semanais com a avaliação de estratégia do próprio agente.

## Para desenvolvedores

O GARY é um **app de desktop (Tauri + Rust)** que coloca um chat amigável na frente de um agente de IA de nível terminal. Você digita; nos bastidores, o GARY conduz a CLI de IA que você escolher (Gemini / Claude / OpenCode), que carrega as skills + engines do GARY para: buscar vagas em vários portais, validar o encaixe lendo a descrição real, personalizar seu CV por cargo e preparar as candidaturas — **parando antes de enviar** (o clique continua sendo humano).

**Agnóstico de modelo/CLI** — o backend você escolhe no chat; a autenticação é o login da própria CLI ou uma API key guardada no chaveiro do sistema operacional. Tudo o que é específico do candidato é DADO, então funciona para qualquer pessoa: entregue seu CV base → o GARY mapeia seus cargos → personaliza por vaga.

### Arquitetura (ponte PTY)
- **Shell:** Tauri (núcleo Rust + webview) — acesso local a arquivos + inicia o navegador de automação.
- **Chat = terminal:** `xterm.js` + um PTY (`portable-pty`) iniciam a CLI de IA interativa; o que você digita → stdin da CLI; saída da CLI → chat.
- **Cérebro:** a CLI carrega `.claude/skills` + `.claude/agents` + `docs/operating-rules.md` (portável, agnóstico do usuário).
- **Engines determinísticos:** `engines/*.mjs` (scrapers de portais, scoring, gerador de CV) — ~0 tokens. O LLM é um **supervisor**, acionado apenas quando é preciso julgamento: erros inesperados, perguntas de candidatura desconhecidas e CVs personalizados por ATS.
- **Contexto do candidato = RAG do NotebookLM:** seu CV + respostas do onboarding são consolidados em um único notebook consultável, para não repetir perguntas e não deixar PII fixa no código.

### Idiomas
A interface vem em **5 idiomas** — English · Español · Português (pt-BR) · Deutsch · 中文 — detectados automaticamente pelo seu sistema operacional (inglês por padrão) e alternáveis em Configurações. O nome "GARY" nunca é traduzido.

### Skills (revisadas antes de instalar — ver `.claude/skills/SKILLS.md`)
GSAP (animações) · ui-ux-pro-max (design system) · MCP Pencil (design→código) · RAG do NotebookLM (`proyecto26/notebooklm-ai-plugin`) · motor de vagas (portado do career-ops).

### Primeiros passos
```bash
corepack enable pnpm   # o GARY usa pnpm (não npm)
pnpm install
pnpm tauri dev
```
Requer Rust ≥ 1.96 + Node ≥ 22.13 + pnpm ≥ 11 (Windows: MSVC C++ Build Tools + WebView2). Veja `CLAUDE.md` para a lista de tarefas do build e `docs/operating-rules.md` para a metodologia.

> **Plataforma: apenas Windows por enquanto.** O instalador é distribuído como um `.exe` do Windows (NSIS). As versões para Linux/macOS estão no roadmap, mas exigem uma etapa de portabilidade e ainda não estão disponíveis.

## Uso responsável e respeitoso

O GARY existe para ajudar **você** a encontrar o emprego *certo* mais rápido — **não** para derrubar sites, fazer spam ou inundar ninguém com lixo. Ele é deliberadamente **controlado e respeitoso por design**:

- **Sem enxames de bots por site.** O GARY nunca dispara muitos bots em paralelo contra um mesmo site — ele **limita a concorrência** (por exemplo, Himalayas ≤ 2 requisições simultâneas, com pausas) justamente para **evitar rate-limits / HTTP 429** e ser gentil com cada plataforma. O paralelismo real é entre fontes *diferentes*, não muitas abas martelando um único site.
- **Qualidade acima de volume — sem spam, sem lixo.** O GARY lê a **descrição real** de cada vaga e aplica um gate de encaixe bidirecional, então mostra correspondências **em menor número, melhores e alinhadas ao seu perfil** em vez de disparar candidaturas genéricas. Nunca se candidata em massa nem gera conteúdo de preenchimento/lixo.
- **A decisão final é do humano.** O GARY preenche a candidatura **até o passo de Enviar e PARA** — *você* revisa e clica em enviar. Nunca envia automaticamente nem resolve captchas.
- **Respeita cada site.** Usa um **navegador de automação dedicado e isolado** (nunca o seu pessoal), respeita vagas fechadas/expiradas, uma-candidatura-por-empresa, cooldowns e os sinais anti-bot de cada site (Cloudflare, 429). Se um site bloqueia a automação, o GARY passa a bola para você em vez de forçar.
- **Suas contas, sua responsabilidade.** Automatizar sites de vagas com sessão iniciada pode conflitar com seus Termos de Serviço; você roda o GARY nas **suas próprias** contas, por sua conta e risco. As proteções reduzem o risco, mas não o eliminam — **respeite os ToS de cada plataforma.**
- **A IA é usada normalmente.** O GARY **não** altera, encapsula, faz jailbreak nem revende nenhum modelo de linguagem — ele simplesmente roda a *sua* CLI de terminal escolhida como um assistente de programação comum, dentro da política de uso do seu provedor de LLM.

**Em resumo:** uma ferramenta open source para *auxiliar* a busca de emprego de uma pessoa real — acelerar a filtragem e a personalização, mantê-la de baixo volume e honesta, e deixar cada envio para o humano. Ela foi feita para **facilitar**, não para quebrar processos ou sites.

## Créditos

O GARY dá crédito ao [`proyecto26/career-ops`](https://github.com/proyecto26/career-ops) — o projeto de automação de busca de emprego com o qual **escalamos o alcance para um app de desktop completo**, com tudo o que o GARY oferece hoje. Partimos dessa base e levamos seu alcance muito além.

## Status

**v0.1.9** — buscas em paralelo por blocos, tokens medidos, vagas expiradas ocultas, paletas, aberturas aleatórias e o idioma da interface para qualquer IA do terminal. Construído passo a passo a partir das especificações em `docs/specs/`.

## ⚖️ Isenção de responsabilidade

O GARY é software livre fornecido **"como está", sem garantia de qualquer tipo**, sob a licença Apache-2.0 (veja as seções de *Isenção de garantia* e *Limitação de responsabilidade*). O GARY é uma ferramenta que **auxilia** a busca de emprego — **você é o único responsável por como o usa e pelo agente de IA/LM que executa através dele.** O autor **não se responsabiliza** por uso indevido, por qualquer violação dos Termos de Serviço de um site ou do seu provedor de LLM, pelos resultados das candidaturas, nem por qualquer dano decorrente do uso — **incluindo o nível de desempenho/concorrência que você escolher no app**, que você configura para a sua própria máquina e contas, por sua conta e risco. Ao usar o GARY, você aceita total responsabilidade por suas ações, contas e dados.

## Licença
[Apache License 2.0](LICENSE) © 2026 Julián Nicholls ([@jnichollsc](https://github.com/jnichollsc)). Open source — livre para usar, modificar e compartilhar; a licença **exige manter a atribuição** e protege o nome "GARY".

---

📜 Procurando o README anterior? **[Leia a versão anterior](README.old.pt.md)**.
