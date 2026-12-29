const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
const decode = value => value.replace(/&(amp|lt|gt|quot|#39);/g, (_entity, key) => ENTITIES[key]);
const channelNames = { say: 'Рядом', world: 'Мир' };
const HISTORY_LIMIT = 100;
const BUBBLE_MS = 4000;

export class ChatUI {
  constructor(root, { canOpen, onOpen, onClose, send, onSay }) {
    Object.assign(this, { root, canOpen, onOpen, onClose, send, onSay });
    this.openButton = root.querySelector('[data-chat-open]');
    this.tabs = [...root.querySelectorAll('[data-chat-filter]')];
    this.log = root.querySelector('[role="log"]');
    this.form = root.querySelector('form');
    this.input = this.form.elements.message;
    this.sendButton = this.form.querySelector('button');
    this.error = root.querySelector('[data-chat-error]');
    this.messages = [];
    this.lastChatId = 0;
    this.generation = 0;
    this.filter = 'all';
    this.composing = false;
    this.sending = false;
    this.openButton.addEventListener('click', () => {
      if (this.composing) this.close();
      else this.open(!matchMedia('(pointer: coarse)').matches);
    });
    for (const tab of this.tabs) tab.addEventListener('click', () => this.setFilter(tab.dataset.chatFilter));
    this.form.addEventListener('submit', event => { event.preventDefault(); void this.submit(); });
    this.root.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !this.composing) return;
      event.preventDefault();
      this.close();
    });
  }

  open(focusInput = true) {
    if (this.composing || !this.canOpen()) return;
    this.onOpen();
    this.composing = true;
    this.root.dataset.composing = 'true';
    this.openButton.setAttribute('aria-expanded', 'true');
    this.openButton.setAttribute('aria-label', 'Закрыть чат');
    this.form.hidden = false;
    document.body.classList.add('chat-composing');
    this.updateChannel();
    this.scrollToEnd();
    if (focusInput) this.input.focus({ preventScroll: true });
  }

  close(restoreFocus = true) {
    if (!this.composing) return;
    this.composing = false;
    this.root.dataset.composing = 'false';
    this.openButton.setAttribute('aria-expanded', 'false');
    this.openButton.setAttribute('aria-label', 'Открыть чат');
    this.form.hidden = true;
    document.body.classList.remove('chat-composing');
    this.setError('');
    if (restoreFocus) this.onClose();
  }

  reset() {
    this.generation++;
    this.messages = [];
    this.lastChatId = 0;
    this.log.replaceChildren();
    this.input.value = '';
    this.setSending(false);
    this.setFilter('all');
    this.close(false);
  }

  get channel() { return this.filter === 'world' ? 'world' : 'say'; }

  updateChannel() {
    this.input.placeholder = channelNames[this.channel];
    this.input.setAttribute('aria-label', `Сообщение в канал «${channelNames[this.channel]}»`);
  }

  setSending(value) {
    this.sending = value;
    this.input.readOnly = value;
    this.sendButton.disabled = value;
  }

  setError(message) {
    this.error.textContent = message;
    this.error.hidden = !message;
  }

  async submit() {
    if (!this.composing || this.sending) return;
    const text = this.input.value.trim();
    if (!text) { this.close(); return; }
    const generation = this.generation;
    this.setError('');
    this.setSending(true);
    try {
      await this.send({ type: 'chat', channel: this.channel, text });
      if (this.generation !== generation) return;
      const explicit = /^\/(say|world)\s/i.exec(text)?.[1].toLowerCase();
      if (explicit && this.filter !== 'all' && this.filter !== explicit) this.setFilter(explicit);
      this.input.value = '';
      this.close();
    } catch (error) {
      if (this.generation === generation) this.setError(error.message || 'Сообщение не отправлено.');
    } finally {
      if (this.generation === generation) this.setSending(false);
    }
  }

  setFilter(channel) {
    this.filter = channel;
    for (const tab of this.tabs) tab.setAttribute('aria-pressed', String(tab.dataset.chatFilter === channel));
    this.log.replaceChildren(...this.messages.filter(message => this.isVisible(message)).map(message => this.row(message)));
    this.updateChannel();
    this.scrollToEnd();
  }

  isVisible(message) { return this.filter === 'all' || message.channel === this.filter; }

  scrollToEnd() { this.log.scrollTop = this.log.scrollHeight; }

  row(message) {
    const row = document.createElement('p');
    row.dataset.channel = message.channel;
    row.dataset.messageId = message.id;
    if (message.channel !== 'system') {
      const name = document.createElement('bdi');
      name.className = 'chat-sender';
      name.textContent = message.senderName;
      if (message.channel === 'world') row.append('[Мир] ');
      row.append(name, ' · ');
    }
    const body = document.createElement('bdi');
    body.textContent = message.text;
    row.append(body);
    return row;
  }

  accept(chat, rtt = 0) {
    if (!chat || chat.lastChatId <= this.lastChatId) return;
    const bottom = this.log.scrollHeight - this.log.scrollTop - this.log.clientHeight < 18;
    for (const received of chat.messages) {
      if (received.id <= this.lastChatId) continue;
      const message = { ...received, text: decode(received.text), senderName: decode(received.senderName) };
      this.messages.push(message);
      if (this.isVisible(message)) this.log.append(this.row(message));
      const age = Math.max(0, chat.serverTime - message.timestamp + rtt / 2);
      if (message.channel === 'say' && age < BUBBLE_MS) this.onSay(message, BUBBLE_MS - age);
    }
    while (this.messages.length > HISTORY_LIMIT) {
      const removed = this.messages.shift();
      if (this.log.firstElementChild?.dataset.messageId === String(removed.id)) this.log.firstElementChild.remove();
    }
    this.lastChatId = chat.lastChatId;
    if (bottom) this.scrollToEnd();
  }
}
