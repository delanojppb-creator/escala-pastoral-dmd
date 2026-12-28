# Coroinhas DMD — Painel de Escala Pastoral Inteligente (PWA Online & Offline)

Aplicativo web instalável (PWA) de gerenciamento de escalas mensais, calendário pastoral interativo, confirmações, substituições e controle de perfis dos Coroinhas e Acólitos — **Doce Mãe de Deus (GEISEL & BESSA)**.

- **Acesso online (HTTPS / GitHub Pages):** https://delanojppb-creator.github.io/escala-pastoral-dmd/
- **Arquivo espelhado Desktop:** `Painel_Escala_Pastoral_Inteligente_DMD.html`
- **Backup preservado (pré-alterações):** `Painel_Escala_Pastoral_Inteligente_DMD_BACKUP_2026-12-28.html`

---

## Principais Melhorias Implementadas

1. **PWA Instalável e Modo Offline (Etapa 1):**
   - `manifest.webmanifest`, ícones personalizados (`icons/`) e tela de abertura (**Coroinhas DMD**).
   - Service Worker (`sw.js`, `v1.2.0`) com abertura completa sem internet (modo avião).
   - Armazenamento principal em **IndexedDB (`CoroinhasDMD_DB`)** com migração automática do `localStorage` e **merge não-destrutivo** com snapshot pré-atualização (novas versões nunca apagam escalas locais).
   - Segurança e privacidade de menores: PIN com hash **SHA-256** (zero senhas em texto aberto), ocultação de telefone/nascimento/token de terceiros para o perfil `COROINHA`, trava de permissão ativa offline e botão **Sair (Logout Seguro)** com limpeza para dispositivos compartilhados.
2. **Sincronização Inteligente e Controle de Conflitos (Etapa 2):**
   - Versionamento por registro (`_rev`, `updated_at`, `updated_by`, `updated_by_profile`, `updated_device`).
   - Fila local persistente (`sync_queue` no IndexedDB) com envio incremental (**Delta**).
   - Três estados claros no cabeçalho: **ONLINE**, **OFFLINE** e **SINCRONIZAÇÃO PENDENTE**, exibição da última sincronização, aviso discreto de dados desatualizados (>24h), botão **Atualizar** manual e reconexão automática.
   - Motor de conflitos 3-way: nunca sobrescreve silenciosamente alterações simultâneas de dois coordenadores; exibe comparação lado a lado na **Central de Sincronização** para decisão auditada.
   - Suporta URL de servidor REST/nuvem gratuita **e** troca manual de pacotes **Delta (.json)** sem servidor dedicado.
3. **Calendário Aprimorado, "Minha Escala" e Confirmações (Etapa 3):**
   - Visualizações **Mensal**, **Semanal** e **Lista**, destaque para **Hoje**, nomes dos coroinhas visíveis diretamente nos cards (sem precisar abrir cada missa), vagas disponíveis e filtros por coroinha, mês e paróquia/local.
   - Aba **Minha Escala** com próximas celebrações, destaque de pendências, histórico de participação, lembretes locais (Web Notifications API) e botões grandes para celular.
   - Fluxo completo de 5 estados: **Pendente de confirmação**, **Confirmado**, **Recusado**, **Substituição solicitada** e **Substituição aprovada**.
4. **Acesso Individual com Privacidade Total (`MINHAS ESCALAS`):**
   - Autenticação individual por **usuário + senha (SHA-256)** vinculada ao **ID interno exclusivo** de cada coroinha (`DMD-AC-xxxx`), nunca apenas pelo nome.
   - Isolamento estrito na camada de dados e na interface: coroinhas acessam exclusivamente **MINHAS ESCALAS** (Lista + Calendário Individual Mensal + Histórico + 3 ações: **CONFIRMAR PRESENÇA**, **NÃO PODEREI COMPARECER**, **SOLICITAR SUBSTITUIÇÃO** sem escolher outro participante), bloqueando `403` para escalas gerais, buscas, troca de perfil ou adulteração de URL.
   - Cofre offline isolado no IndexedDB (`coroinha_vault`) contendo somente os dados do usuário autenticado.
   - Notificações individuais ao publicar nova escala (enviadas apenas aos coroinhas efetivamente escalados).
   - **Painel da Coordenação** com indicadores de escalados, confirmações recebidas, pendentes, solicitações de substituição e indisponibilidades (filtros por mês, celebração e coroinha) + gestão de senhas/acessos individuais na aba **Usuários**.

### Credenciais Iniciais (Redefiníveis em Usuários)
- **Administrador:** `admin` / `admin2026`
- **Coordenadores:** `coord.geisel` / `coord2026` e `coord.bessa` / `coord2026`
- **Contas individuais de teste (Coroinhas):** `coroinha.a` / `dmd1234` e `coroinha.b` / `dmd5678`

---

## Como Instalar no Celular

> **Requisito:** abrir pelo endereço **HTTPS** (ex.: GitHub Pages) ao menos uma vez com internet para o Service Worker salvar os arquivos localmente.

- **Android (Chrome / Edge):**
  1. Acesse o link do aplicativo.
  2. Toque no botão **Instalar App** no topo (ou no menu `⋮` → **Instalar aplicativo / Adicionar à tela inicial**).
  3. Confirme **Coroinhas DMD** — o ícone aparecerá na tela inicial e abrirá mesmo em modo avião.
- **iPhone / iPad (Safari):**
  1. Abra o link no **Safari**.
  2. Toque em **Compartilhar** (`⎋`) → **Adicionar à Tela de Início** → **Adicionar**.

---

## Como Funciona a Sincronização

1. **Online:** ao conectar uma URL na **Central de Sincronização** (ou trocar pacotes **Delta .json**), o app envia apenas registros alterados (`sync_queue`) e aplica atualizações mais recentes no IndexedDB.
2. **Offline:** consultas de escalas já baixadas (passadas e futuras) funcionam normalmente; alterações autorizadas ficam guardadas na fila local (`SINCRONIZAÇÃO PENDENTE`).
3. **Retorno da internet:** a sincronização dispara automaticamente, confirma ao usuário e, se outro coordenador tiver alterado o mesmo registro, abre alerta de **CONFLITO** sem perder nenhuma das versões.

---

## O Que Depende de Internet e Limitações Técnicas

- **Funciona 100% offline (após o 1º acesso):** abrir o app instalado, consultar meses/escalas já salvos, usar filtros Mensal/Semanal/Lista, consultar **Minha Escala** e histórico, registrar alterações permitidas na fila local, importar planilhas `.xlsx` e exportar backups/deltas.
- **Depende de internet:** primeiro acesso para instalar/cachear o PWA, sincronização em tempo real entre celulares diferentes via servidor remoto, envio de avisos entre aparelhos distintos e importação de planilhas antigas no formato binário `.xls` (converter para `.xlsx` elimina essa dependência).
- **Limitações técnicas:**
  - Hospedagem em **HTTPS** (ou `localhost`) é obrigatória para Service Worker e instalação PWA — abrir diretamente via `file://` mantém o IndexedDB funcionando, porém sem Service Worker.
  - No GitHub Pages (estático), a sincronização em tempo real entre celulares exige configurar um endpoint gratuito (ex.: Cloudflare Worker, Supabase ou Google Apps Script) na Central de Sincronização; sem servidor configurado, a troca de alterações entre coordenadores funciona via **Exportar / Mesclar Delta (.json)**.
  - Notificações nativas no iOS exigem que o PWA esteja instalado na Tela de Início (iOS 16.4+).
