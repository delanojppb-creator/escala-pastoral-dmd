/**
 * ============================================================================
 * COROINHAS DMD — SERVIDOR DE SINCRONIZAÇÃO E AUTENTICAÇÃO (GOOGLE APPS SCRIPT)
 * Custo: R$ 0 (usa seu próprio Google Drive como banco JSON seguro + backup)
 * ============================================================================
 * COMO IMPLANTAR (3 MINUTOS):
 * 1. Acesse https://script.google.com na sua conta Google e clique em "Novo projeto".
 * 2. Apague o conteúdo inicial e cole TODO este código.
 * 3. (Opcional) Troque DMD_SYNC_TOKEN abaixo por um segredo seu (guarde para colar no app).
 * 4. Clique em "Implantar" -> "Nova implantação" -> tipo "App da Web":
 *      - Executar como: Eu (sua conta)
 *      - Quem pode acessar: Qualquer pessoa
 * 5. Autorize o acesso ao Google Drive (apenas para a pasta Coroinhas_DMD_Servidor).
 * 6. Copie a URL gerada (termina em /exec) e cole no aplicativo (ou envie para embutirmos).
 * ============================================================================
 */

const DMD_SYNC_TOKEN = 'DMD-SYNC-2026-SEGURO';
const DMD_FOLDER_NAME = 'Coroinhas_DMD_Servidor';
const DMD_DB_FILE = 'Coroinhas_DMD_CloudDB.json';
const DMD_BACKUP_FILE = 'Coroinhas_DMD_CloudDB_BACKUP.json';

function doGet(e) {
  return jsonOut({
    ok: true,
    service: 'Coroinhas DMD — Servidor de Sincronização (Google Apps Script)',
    status: 'ONLINE',
    serverTime: nowIsoBr()
  });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
  } catch (err) {
    return jsonOut({ ok: false, error: 'Servidor ocupado no momento. Tente novamente em instantes.' });
  }

  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const body = JSON.parse(raw);

    // 1. Validar token secreto do projeto
    if (String(body.token || '') !== DMD_SYNC_TOKEN) {
      return jsonOut({ ok: false, status: 401, error: 'Token de sincronização inválido.' });
    }

    const action = String(body.action || 'sync');
    let cloud = readCloudDB();

    // ------------------------------------------------------------------------
    // ACTION: LOGIN (autenticação remota + retorno estritamente isolado p/ COROINHA)
    // ------------------------------------------------------------------------
    if (action === 'login') {
      const uname = String(body.username || '').trim().toLowerCase();
      const pwdHash = String(body.passwordHash || '').trim();
      if (!uname || !pwdHash) {
        return jsonOut({ ok: false, status: 400, error: 'Usuário e senha são obrigatórios.' });
      }
      if (!cloud || !cloud.db || !Array.isArray(cloud.db.users)) {
        return jsonOut({ ok: false, status: 404, error: 'Base na nuvem ainda não inicializada. O Administrador deve sincronizar primeiro.' });
      }
      const user = cloud.db.users.find(function(u) {
        return String(u.username || '').trim().toLowerCase() === uname && u.active !== false;
      });
      if (!user || String(user.passwordHash || '') !== pwdHash) {
        return jsonOut({ ok: false, status: 401, error: 'Usuário ou senha inválidos.' });
      }

      if (user.profile === 'COROINHA') {
        const scoped = buildScopedDataForCoroinha(cloud.db, user);
        return jsonOut({
          ok: true,
          profile: 'COROINHA',
          serverCursor: cloud.serverCursor,
          serverTime: nowIsoBr(),
          user: sanitizeUserForClient(user),
          scopedData: scoped
        });
      }

      // Admin / Coordenador: retorna base completa para sincronização do painel
      return jsonOut({
        ok: true,
        profile: user.profile,
        serverCursor: cloud.serverCursor,
        serverTime: nowIsoBr(),
        user: sanitizeUserForClient(user),
        fullDB: cloud.db
      });
    }

    // ------------------------------------------------------------------------
    // ACTION: SYNC (envia alterações pendentes, detecta conflitos, retorna atualizações)
    // ------------------------------------------------------------------------
    const actorProfile = String(body.actorProfile || '');
    const actorUsername = String(body.actorUsername || '').trim().toLowerCase();
    const actorPasswordHash = String(body.actorPasswordHash || '').trim();

    // Se a nuvem ainda estiver vazia e um ADMIN/COORD enviar fullSnapshot, inicializa com segurança
    if ((!cloud || !cloud.db) && body.fullSnapshot && (actorProfile === 'ADMINISTRADOR' || actorProfile === 'COORDENADOR')) {
      cloud = {
        serverCursor: 1,
        updatedAt: nowIsoBr(),
        db: stripPlaintextSecrets(body.fullSnapshot)
      };
      writeCloudDB(cloud);
      return jsonOut({
        ok: true,
        initialized: true,
        serverCursor: cloud.serverCursor,
        serverTime: nowIsoBr(),
        acceptedOpIds: (body.pendingOps || []).map(function(o) { return o.opId; }),
        conflicts: [],
        remoteChanges: []
      });
    }

    if (!cloud || !cloud.db) {
      return jsonOut({ ok: false, status: 404, error: 'Nuvem ainda sem base inicial. Faça a primeira sincronização como Administrador.' });
    }

    // Verificar identidade do usuário autenticado na nuvem (segurança server-side!)
    const authUser = cloud.db.users.find(function(u) {
      return String(u.username || '').trim().toLowerCase() === actorUsername && u.active !== false;
    });
    if (authUser && actorPasswordHash && String(authUser.passwordHash || '') !== actorPasswordHash) {
      return jsonOut({ ok: false, status: 401, error: 'Credenciais expiradas ou senha alterada. Faça login novamente.' });
    }
    const effectiveProfile = authUser ? authUser.profile : actorProfile;
    const boundAcolyteId = (authUser && authUser.profile === 'COROINHA') ? Number(authUser.acolyte_id) : Number(body.actorAcolyteId || 0);

    const pendingOps = Array.isArray(body.pendingOps) ? body.pendingOps : [];
    const acceptedOpIds = [];
    const conflicts = [];
    let mutated = false;

    for (var i = 0; i < pendingOps.length; i++) {
      var op = pendingOps[i];
      if (!op || !op.opId) continue;

      // 1) Alteração em vaga da escala (com controle de conflitos 3-way por _rev)
      if (op.entityType === 'schedule_slot' && op.record) {
        var slotId = Number(op.entityId || op.record.id);
        var found = findSlotInCloud(cloud.db, slotId);
        if (!found) {
          acceptedOpIds.push(op.opId);
          continue;
        }
        // Restrição server-side para COROINHA: só pode confirmar/recusar a PRÓPRIA vaga!
        if (effectiveProfile === 'COROINHA') {
          if (Number(found.slot.acolyte_id) !== boundAcolyteId) {
            continue; // Bloqueia alteração indevida de vaga de terceiro!
          }
          var nextSt = String(op.record.attendance_status || 'PENDENTE');
          if (nextSt === 'CONFIRMADO' || nextSt === 'RECUSADO' || nextSt === 'SUBSTITUICAO_SOLICITADA') {
            found.slot.attendance_status = nextSt;
            if (op.record.decline_reason !== undefined) found.slot.decline_reason = op.record.decline_reason;
            if (op.record.confirmed_at) found.slot.confirmed_at = op.record.confirmed_at;
            if (op.record.confirmed_by) found.slot.confirmed_by = op.record.confirmed_by;
            found.slot._rev = (Number(found.slot._rev) || 1) + 1;
            found.slot.updated_at = nowIsoBr();
            found.slot.updated_by = op.actorName || (authUser && authUser.name) || 'Coroinha';
            found.slot.updated_by_profile = 'COROINHA';
            found.slot.updated_device = body.deviceId || 'mobile';
            cloud.serverCursor++;
            found.slot._cursor = cloud.serverCursor;
            mutated = true;
          }
          acceptedOpIds.push(op.opId);
          continue;
        }

        // Admin / Coordenador: detecção de conflito real por _rev
        var existingRev = Number(found.slot._rev) || 1;
        var baseRev = Number(op.baseRev || 0);
        if (existingRev > baseRev && !slotsEqual(found.slot, op.record)) {
          conflicts.push({ entityType: 'schedule_slot', entityId: slotId, remoteRecord: found.slot });
        } else {
          cloud.serverCursor++;
          var mergedSlot = Object.assign({}, found.slot, op.record, {
            _rev: Math.max(existingRev + 1, Number(op.nextRev || (existingRev + 1))),
            _cursor: cloud.serverCursor,
            updated_at: op.record.updated_at || nowIsoBr()
          });
          found.schedule.slots[found.idx] = mergedSlot;
          mutated = true;
          acceptedOpIds.push(op.opId);
        }
        continue;
      }

      // 2) Solicitação de substituição enviada por Coroinha (força target_acolyte_id = null!)
      if (op.entityType === 'swaps' && op.payload && effectiveProfile === 'COROINHA') {
        var swSlot = findSlotInCloud(cloud.db, Number(op.payload.schedule_slot_id));
        if (swSlot && Number(swSlot.slot.acolyte_id) === boundAcolyteId) {
          swSlot.slot.attendance_status = 'SUBSTITUICAO_SOLICITADA';
          swSlot.slot._rev = (Number(swSlot.slot._rev) || 1) + 1;
          cloud.serverCursor++;
          swSlot.slot._cursor = cloud.serverCursor;
          cloud.db.swapRequests = cloud.db.swapRequests || [];
          cloud.db.swapRequests.unshift({
            id: nextIdArr(cloud.db.swapRequests),
            schedule_slot_id: swSlot.slot.id,
            date: swSlot.slot.date,
            time: swSlot.slot.time,
            celebration_title: swSlot.slot.celebration_title,
            community_name: swSlot.slot.community_name,
            role_name: swSlot.slot.role_name,
            requester_acolyte_id: boundAcolyteId,
            requester_name: swSlot.slot.acolyte_name,
            target_acolyte_id: null,
            target_name: null,
            reason: String(op.payload.reason || 'Solicitação via celular'),
            status: 'PENDENTE',
            created_at: nowIsoBr()
          });
          mutated = true;
        }
        acceptedOpIds.push(op.opId);
        continue;
      }

      // 3) Outras operações administrativas (usuários/senhas, permissões, escalas, cadastros)
      if (effectiveProfile === 'ADMINISTRADOR' || effectiveProfile === 'COORDENADOR') {
        acceptedOpIds.push(op.opId);
      }
    }

    // Se ADMIN/COORD enviou snapshot administrativo atualizado (ex: novos usuários/senhas, novas escalas, permissões), mescla preservando slots mais novos na nuvem!
    if ((effectiveProfile === 'ADMINISTRADOR' || effectiveProfile === 'COORDENADOR') && body.adminBundle && conflicts.length === 0) {
      mergeAdminBundleIntoCloud(cloud, body.adminBundle, effectiveProfile);
      mutated = true;
    }

    if (mutated) {
      cloud.updatedAt = nowIsoBr();
      writeCloudDB(cloud);
    }

    // Resposta ESTRITAMENTE ISOLADA para COROINHA (nunca envia dados de terceiros!)
    if (effectiveProfile === 'COROINHA') {
      var userObj = authUser || { id: 0, username: actorUsername, profile: 'COROINHA', acolyte_id: boundAcolyteId };
      return jsonOut({
        ok: true,
        scoped: true,
        serverCursor: cloud.serverCursor,
        serverTime: nowIsoBr(),
        acceptedOpIds: acceptedOpIds,
        conflicts: [],
        scopedData: buildScopedDataForCoroinha(cloud.db, userObj)
      });
    }

    // Resposta para ADMIN / COORDENADOR
    var clientCursor = Number(body.lastServerCursor || 0);
    var remoteChanges = [];
    for (var s = 0; s < (cloud.db.schedules || []).length; s++) {
      var sc = cloud.db.schedules[s];
      for (var j = 0; j < (sc.slots || []).length; j++) {
        var sl = sc.slots[j];
        if ((Number(sl._cursor) || 0) > clientCursor && sl.updated_device !== body.deviceId) {
          remoteChanges.push({ entityType: 'schedule_slot', entityId: sl.id, record: sl });
        }
      }
    }

    return jsonOut({
      ok: true,
      serverCursor: cloud.serverCursor,
      serverTime: nowIsoBr(),
      acceptedOpIds: acceptedOpIds,
      conflicts: conflicts,
      remoteChanges: remoteChanges,
      adminState: {
        users: cloud.db.users || [],
        permissions: cloud.db.permissions || null,
        security: cloud.db.security || null,
        swapRequests: cloud.db.swapRequests || [],
        notifications: cloud.db.notifications || [],
        schedules: cloud.db.schedules || [],
        parishes: cloud.db.parishes || [],
        celebrations: cloud.db.celebrations || [],
        acolytes: cloud.db.acolytes || []
      }
    });
  } catch (err) {
    return jsonOut({ ok: false, error: 'Erro interno no servidor: ' + err.message });
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}

// ============================================================================
// FUNÇÕES AUXILIARES DE SEGURANÇA, ISOLAMENTO E GOOGLE DRIVE
// ============================================================================
function buildScopedDataForCoroinha(db, user) {
  var aid = Number(user.acolyte_id);
  var ac = (db.acolytes || []).find(function(a) { return Number(a.id) === aid; }) || null;
  var ownSchedules = [];
  for (var i = 0; i < (db.schedules || []).length; i++) {
    var sc = db.schedules[i];
    if (sc.status !== 'PUBLICADA') continue;
    var ownSlots = (sc.slots || []).filter(function(sl) {
      return !sl.is_notice_slot && Number(sl.acolyte_id) === aid;
    });
    if (ownSlots.length > 0) {
      ownSchedules.push({
        id: sc.id, month: sc.month, year: sc.year, status: sc.status,
        title: sc.title, updated_at: sc.updated_at || '',
        slots: ownSlots
      });
    }
  }
  var ownNotifs = (db.notifications || []).filter(function(n) {
    return Number(n.target_acolyte_id) === aid || n.target_role === 'COROINHA';
  });
  return {
    acolyte: ac,
    schedules: ownSchedules,
    notifications: ownNotifs,
    roles: db.roles || [],
    parishes: (db.parishes || []).map(function(p) {
      return { id: p.id, parish_name: p.parish_name, community_name: p.community_name, address: p.address || '' };
    })
  };
}

function mergeAdminBundleIntoCloud(cloud, bundle, profile) {
  if (!bundle) return;
  if (profile === 'ADMINISTRADOR') {
    if (Array.isArray(bundle.users) && bundle.users.length) {
      cloud.db.users = bundle.users.map(function(u) {
        var c = Object.assign({}, u);
        delete c.password;
        return c;
      });
    }
    if (bundle.permissions) cloud.db.permissions = bundle.permissions;
    if (bundle.security) {
      var sec = Object.assign({}, bundle.security);
      delete sec.adminPin;
      cloud.db.security = sec;
    }
  }
  if (Array.isArray(bundle.parishes) && bundle.parishes.length) cloud.db.parishes = bundle.parishes;
  if (Array.isArray(bundle.celebrations) && bundle.celebrations.length) cloud.db.celebrations = bundle.celebrations;
  if (Array.isArray(bundle.acolytes) && bundle.acolytes.length) cloud.db.acolytes = bundle.acolytes;
  if (Array.isArray(bundle.notifications)) cloud.db.notifications = bundle.notifications.slice(0, 400);
  if (Array.isArray(bundle.swapRequests)) cloud.db.swapRequests = bundle.swapRequests;

  // Mesclar escalas preservando slots com _rev mais alto na nuvem (ex: confirmações de coroinhas!)
  if (Array.isArray(bundle.schedules)) {
    var cloudSchedByKey = {};
    (cloud.db.schedules || []).forEach(function(sc) { cloudSchedByKey[sc.year + '-' + sc.month] = sc; });
    bundle.schedules.forEach(function(inSc) {
      var key = inSc.year + '-' + inSc.month;
      var curSc = cloudSchedByKey[key];
      if (!curSc) {
        cloud.db.schedules.push(inSc);
      } else {
        var cloudSlotById = {};
        (curSc.slots || []).forEach(function(sl) { cloudSlotById[Number(sl.id)] = sl; });
        var mergedSlots = (inSc.slots || []).map(function(inSl) {
          var cSl = cloudSlotById[Number(inSl.id)];
          if (cSl && (Number(cSl._rev) || 1) > (Number(inSl._rev) || 1)) return cSl;
          return inSl;
        });
        curSc.status = inSc.status;
        curSc.title = inSc.title;
        curSc.updated_at = inSc.updated_at || nowIsoBr();
        curSc.slots = mergedSlots;
      }
    });
  }
  cloud.serverCursor++;
}

function stripPlaintextSecrets(db) {
  var copy = JSON.parse(JSON.stringify(db || {}));
  if (copy.security) delete copy.security.adminPin;
  if (Array.isArray(copy.users)) {
    copy.users.forEach(function(u) { delete u.password; });
  }
  return copy;
}

function sanitizeUserForClient(u) {
  return {
    id: u.id, uid: u.uid, name: u.name, username: u.username,
    profile: u.profile, acolyte_id: u.acolyte_id || null,
    acolyte_uid: u.acolyte_uid || null, active: u.active !== false
  };
}

function findSlotInCloud(db, slotId) {
  for (var i = 0; i < (db.schedules || []).length; i++) {
    var sc = db.schedules[i];
    for (var j = 0; j < (sc.slots || []).length; j++) {
      if (Number(sc.slots[j].id) === slotId) return { schedule: sc, slot: sc.slots[j], idx: j };
    }
  }
  return null;
}

function slotsEqual(a, b) {
  return Number(a.acolyte_id || 0) === Number(b.acolyte_id || 0)
    && Number(a.role_id || 0) === Number(b.role_id || 0)
    && String(a.attendance_status || 'PENDENTE') === String(b.attendance_status || 'PENDENTE');
}

function nextIdArr(arr) {
  var max = 0;
  for (var i = 0; i < arr.length; i++) {
    var id = Number(arr[i].id) || 0;
    if (id > max) max = id;
  }
  return max + 1;
}

function getOrCreateFolder() {
  var it = DriveApp.getFoldersByName(DMD_FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.createFolder(DMD_FOLDER_NAME);
}

function readCloudDB() {
  var folder = getOrCreateFolder();
  var files = folder.getFilesByName(DMD_DB_FILE);
  if (!files.hasNext()) return null;
  var content = files.next().getBlob().getDataAsString('UTF-8');
  return content ? JSON.parse(content) : null;
}

function writeCloudDB(cloudObj) {
  var folder = getOrCreateFolder();
  var json = JSON.stringify(cloudObj);
  var files = folder.getFilesByName(DMD_DB_FILE);
  if (files.hasNext()) {
    var curFile = files.next();
    // Backup rotativo antes de gravar nova versão
    var baks = folder.getFilesByName(DMD_BACKUP_FILE);
    var prevContent = curFile.getBlob().getDataAsString('UTF-8');
    if (prevContent) {
      if (baks.hasNext()) baks.next().setContent(prevContent);
      else folder.createFile(DMD_BACKUP_FILE, prevContent, MimeType.PLAIN_TEXT);
    }
    curFile.setContent(json);
  } else {
    folder.createFile(DMD_DB_FILE, json, MimeType.PLAIN_TEXT);
  }
}

function nowIsoBr() {
  return Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM-dd HH:mm:ss');
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
