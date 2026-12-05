'use strict';

(async () => {
  const api = window.generationConfirm;
  if (!api) return;

  const res = await api.ready();
  if (!res?.ok) {
    await api.cancel();
    return;
  }

  const { theme, ui, unlockMs = 800, payload = {} } = res.value;
  const lang = ui?.language === 'en' ? 'en' : 'zh-CN';
  const msgs = ui?.messages ?? {};
  const t = key => (msgs[key] && typeof msgs[key] === 'string' ? msgs[key] : key);

  document.documentElement.dataset.theme = theme === 'light' ? 'light' : 'dark';
  document.documentElement.lang = lang;
  document.title = payload.title || t('单次生成确认');

  const $ = id => document.getElementById(id);
  $('gc-title').textContent = payload.title || t('单次生成确认');
  $('gc-message').textContent = payload.message || '';

  const isAgent = payload.origin === 'agent';
  const originEl = $('gc-origin');
  originEl.textContent = isAgent ? t('AI 助手发起') : t('你点击发起');
  originEl.classList.add(isAgent ? 'is-agent' : 'is-user');

  const costEl = $('gc-cost');
  if (payload.injected) {
    costEl.textContent = t('工程模拟 · 不扣费');
    costEl.classList.add('is-free');
  } else if (payload.local) {
    costEl.textContent = t('本机免费 · 不扣费');
    costEl.classList.add('is-free');
  } else {
    costEl.textContent = t('单次请求 · 可能计费');
  }

  $('lbl-model').textContent = t('模型');
  $('lbl-conn').textContent = t('连接');
  $('lbl-mode').textContent = t('模式');
  $('lbl-io').textContent = t('输入 / 输出');
  $('lbl-details').textContent = t('查看完整请求摘要');

  const summary = payload.summary ?? {};
  $('val-model').textContent = summary.modelName || '—';
  $('val-conn').textContent = summary.connection || '—';
  $('val-mode').textContent = summary.mode || '—';
  const imgCount = Number.isInteger(summary.imageCount) ? summary.imageCount : 0;
  $('val-io').textContent =
    lang === 'en'
      ? `${imgCount} image(s) → 1 output`
      : `${imgCount} 张图片 → 1 个输出`;

  const params = summary.parameters && typeof summary.parameters === 'object' ? summary.parameters : {};
  const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '');
  if (entries.length) {
    const chips = $('gc-chips');
    chips.hidden = false;
    for (const [k, v] of entries.slice(0, 12)) {
      const chip = document.createElement('span');
      chip.className = 'gc-chip';
      chip.textContent = `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`;
      chips.appendChild(chip);
    }
  }

  if (isAgent) {
    const note = $('gc-agent-note');
    note.hidden = false;
    const scopeText = payload.agentMeta?.clientName
      ? `${t('本次生成由本机 AI 助手发起')}（${payload.agentMeta.clientName}）。${t('AI 助手不能代替你批准扣费，请核对上方模型、参数与素材后再决定。')}`
      : `${t('本次生成由本机 AI 助手发起')}。${t('AI 助手不能代替你批准扣费，请核对上方模型、参数与素材后再决定。')}`;
    note.textContent = scopeText;
  }

  const detailText = String(payload.detail || '');
  const parts = detailText.split(/\n\n+/);
  $('gc-warning').textContent = parts.length > 1 ? parts.slice(1).join(' ') : detailText;
  $('gc-detail-text').textContent = detailText;

  const btnCancel = $('btn-cancel');
  const btnApprove = $('btn-approve');
  const approveLabel = payload.approveLabel || t('确认一次提交');
  btnCancel.textContent = payload.cancelLabel || t('取消');

  // Default focus is always Cancel so accidental Enter never confirms a paid submission.
  btnCancel.focus();

  let unlocked = false;
  let busy = false;
  const started = Date.now();
  const updateUnlock = () => {
    const remain = unlockMs - (Date.now() - started);
    if (remain <= 0) {
      unlocked = true;
      btnApprove.disabled = false;
      btnApprove.textContent = approveLabel;
      return;
    }
    btnApprove.disabled = true;
    const secs = (remain / 1000).toFixed(1);
    btnApprove.textContent = `${t('请核对')} (${secs}s)`;
    setTimeout(updateUnlock, 80);
  };
  updateUnlock();

  const doCancel = async () => {
    if (busy) return;
    busy = true;
    btnCancel.disabled = true;
    btnApprove.disabled = true;
    await api.cancel();
  };

  btnCancel.addEventListener('click', () => void doCancel());

  btnApprove.addEventListener('click', async () => {
    if (!unlocked || busy) return;
    busy = true;
    btnCancel.disabled = true;
    btnApprove.disabled = true;
    const out = await api.approve();
    if (!out?.ok) {
      busy = false;
      btnCancel.disabled = false;
      btnApprove.disabled = !unlocked;
      const errEl = $('gc-error');
      errEl.hidden = false;
      errEl.textContent =
        out?.error?.code === 'CONFIRM_UNLOCK_WAIT'
          ? t('请稍候再点击确认')
          : out?.error?.message || t('确认未完成，请重试或取消');
    }
  });

  // Escape always cancels; Enter never submits approval.
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      e.preventDefault();
      void doCancel();
    } else if (e.key === 'Enter' && document.activeElement === btnApprove) {
      e.preventDefault();
    }
  });
})();
