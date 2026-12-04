function updateSessionStorage() {
    sessionStorage.convId = chatbot.botConfig.convId;
    sessionStorage.setItem('inputConfig', JSON.stringify(chatbot.inputConfig));
    sessionStorage.setItem('messages', JSON.stringify(chatbot.botConfig.messages));
}

function restoreFromSessionStorage() {
    chatbot.botConfig.convId = sessionStorage.convId;
    chatbot.inputConfig = JSON.parse(sessionStorage.inputConfig);
    chatbot.botConfig.messages = JSON.parse(sessionStorage.messages);
}

function clearSessionStorage() {
    sessionStorage.removeItem('convId');
    sessionStorage.removeItem('inputConfig');
    sessionStorage.removeItem('messages');
}

// The live region update must land after the focus announcement, otherwise screen readers cut it off.
const ANNOUNCE_AFTER_FOCUS_DELAY_MS = 300;
// Emptying then refilling in the same frame is invisible to the accessibility tree: identical replies would be skipped.
const ANNOUNCE_REFRESH_DELAY_MS = 100;
const ANNOUNCE_CLEAR_DELAY_MS = 10000;

let pendingAnnouncement = '';
let announceTimers = [];
let pendingAcceptNlu = null;

function visibleAnnouncementText(html) {
    const doc = new DOMParser().parseFromString(html || '', 'text/html');
    const blockTags = new Set(['ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'BR', 'DD', 'DIV', 'DL', 'DT', 'FIGCAPTION', 'FIGURE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HR', 'LI', 'OL', 'P', 'PRE', 'SECTION', 'TABLE', 'TR', 'UL']);
    const parts = [];
    const walk = function (node) {
        if (node.nodeType === Node.TEXT_NODE) {
            parts.push(node.textContent);
            return;
        }
        if (node.nodeType !== Node.ELEMENT_NODE || node.getAttribute('aria-hidden') === 'true') {
            return;
        }
        if (node.tagName === 'IMG') {
            const alt = (node.getAttribute('alt') || '').trim();
            if (alt) {
                parts.push(' ' + alt + ' ');
            }
            return;
        }
        const isBlock = blockTags.has(node.tagName);
        if (isBlock) {
            parts.push(' ');
        }
        Array.prototype.forEach.call(node.childNodes, walk);
        if (isBlock) {
            parts.push(' ');
        }
    };
    Array.prototype.forEach.call(doc.body.childNodes, walk);
    return parts.join('').replace(/\s+/g, ' ').trim();
}

function clearAnnounceTimers() {
    announceTimers.forEach(clearTimeout);
    announceTimers = [];
}

function announceBotMessage(text, delay = 0) {
    clearAnnounceTimers();
    chatbot.botStatusMessage = '';
    announceTimers.push(setTimeout(function () {
        chatbot.botStatusMessage = text;
        announceTimers.push(setTimeout(function () {
            chatbot.botStatusMessage = '';
        }, ANNOUNCE_CLEAR_DELAY_MS));
    }, delay + ANNOUNCE_REFRESH_DELAY_MS));
}

function resetAnnouncements() {
    clearAnnounceTimers();
    pendingAnnouncement = '';
    chatbot.botStatusMessage = '';
}

function appendAnnouncement(fragment) {
    if (!fragment) {
        return;
    }
    pendingAnnouncement = pendingAnnouncement ? pendingAnnouncement + ' ' + fragment : fragment;
}

function flushAnnouncement() {
    const text = pendingAnnouncement;
    pendingAnnouncement = '';
    if (text) {
        announceBotMessage('Chatbot : ' + text, ANNOUNCE_AFTER_FOCUS_DELAY_MS);
    }
}

function labelsAnnouncement(prefix, items) {
    const labels = (items || [])
        .map(function (item) { return visibleAnnouncementText(item.label); })
        .filter(Boolean);
    return labels.length ? prefix + ' : ' + labels.join(', ') : '';
}

function setParametersFromHttpResponse(httpResponse, announce) {
    chatbot.botConfig.convId = httpResponse.data.metadatas.sessionId;
    updateSessionStorage();
    _handleResponse(httpResponse, false, announce);
}

function startConversation(announce = false) {
    chatbot.botConfig.lastUserInteraction = Date.now();
    const urlPage = window.location.href;
    scanContextKeys(new Map(Object.entries(chatbot.contextMap))).then(value => {
        chatbot.context = value;
        if (chatbot.context['url'] === undefined) {
            chatbot.context['url'] = urlPage;
        }
        if (sessionStorage.convId) {
            restoreFromSessionStorage();
            _scrollToBottom();
            focusInputIfActive();
        } else {
            axios.post(chatbot.botConfig.botUrl + '/start', {message: null, metadatas: {'context': chatbot.context}})
                .then(function (httpResponse) {
                    setParametersFromHttpResponse(httpResponse, announce);
                })
                .catch(() => {
                    // error
                    chatbot.botConfig.error = true;
                    chatbot.botConfig.processing = false;
                    _scrollToBottom();
                });
        }
    });
}

function _handleResponse(httpResponse, isRating, announce = false) {
    // success
    if (httpResponse.data.metadatas.sessionId && chatbot.botConfig.convId !== httpResponse.data.metadatas.sessionId) {
        refreshBot(true);
        setParametersFromHttpResponse(httpResponse, announce);

    } else {
        const responses = httpResponse.data.htmlTexts;
        const buttons = httpResponse.data.choices;
        const cards = httpResponse.data.cards;
        const files = httpResponse.data.files;
        const choiceDisplay = httpResponse.data.metadatas && httpResponse.data.metadatas.choicedisplay;
        pendingAcceptNlu = httpResponse.data.acceptNlu !== undefined ? httpResponse.data.acceptNlu : true;
        chatbot.botConfig.rating = httpResponse.data.rating.enabled;
        chatbot.botConfig.ratingType = httpResponse.data.rating.type;
        chatbot.botConfig.isEnded = httpResponse.data.status === 'Ended' && !isRating;
        if (httpResponse.data.metadatas && httpResponse.data.metadatas.avatar) {
            chatbot.botConfig.botAvatar = 'data:image/png;base64,' + httpResponse.data.metadatas.avatar;
        }

        if (httpResponse.data.metadatas && httpResponse.data.metadatas.jsevent) {
            parent.postMessage({jsevent: httpResponse.data.metadatas.jsevent}, '*');
        }

        if (httpResponse.data.metadatas && httpResponse.data.metadatas.welcometour) {
            parent.postMessage({welcomeTour: httpResponse.data.metadatas.welcometour}, '*');
        }

        for (let i = 0; i < responses.length - 1; i++) {
            chatbot.botConfig.watingMessagesStack.push({text: responses[i], announce: announce});
        }
        chatbot.botConfig.watingMessagesStack.push({
            text: responses[responses.length - 1],
            buttons: buttons,
            cards: cards,
            files: files,
            choiceDisplay: choiceDisplay,
            announce: announce
        });

        _displayMessages();
    }
}

function _displayMessages() {
    if (chatbot.botConfig.watingMessagesStack.length > 0) {
        const currentMessage = chatbot.botConfig.watingMessagesStack.shift();
        let watingTime = chatbot.botConfig.lastUserInteraction - Date.now() + chatbot.botConfig.minTimeBetweenMessages;

        if (chatbot.botConfig.devMode === true) {
            watingTime = 0;
        }

        sleep(watingTime).then(function () {
            _processResponse(currentMessage);
            chatbot.botConfig.lastUserInteraction = Date.now();
            _displayMessages();
        });

        Vue.nextTick(() => {
            addPopins();
        });
    } else {
        chatbot.inputConfig.showRating = chatbot.botConfig.rating && chatbot.botConfig.ratingType === 'SIMPLE' && chatbot.inputConfig.rating === 0;
        chatbot.botConfig.processing = false;
        if (chatbot.botConfig.keepAction) {
            const typedText = chatbot.inputConfig.responseText;
            chatbot.inputConfig = chatbot.botConfig.prevInputConfig;
            chatbot.inputConfig.responseText = typedText;
            chatbot.botConfig.keepAction = false;
            updateSessionStorage();
        }
        applyAcceptNlu();
        focusInputIfActive();
        flushAnnouncement();
    }
}

function _processResponse(response) {
    const lastMsg = chatbot.botConfig.messages[chatbot.botConfig.messages.length - 1];
    if (response.text !== undefined && response.text !== '') {
        if (lastMsg && !lastMsg.sent) {
            // ajoute un message à un précédent message du bot
            lastMsg.text.push(response.text);
        } else {
            // première réponse du bot
            if (chatbot.customConfig.displayAvatar) {
                chatbot.botConfig.messages.push({
                    avatar: chatbot.botConfig.botAvatar,
                    text: [response.text],
                    bgColor: 'grey-grdf'
                });
            } else {
                chatbot.botConfig.messages.push({
                    text: [response.text],
                    bgColor: 'grey-grdf'
                });
            }
        }
        updateSessionStorage();

    }

    if (response.buttons) {
        chatbot.inputConfig.choiceDisplay = response.choiceDisplay || '';
        response.buttons.forEach(function (value, key) {
            chatbot.inputConfig.buttons.push(value);
        }, chatbot);
        updateSessionStorage();
    }

    if (response.cards) {
        response.cards.forEach(function (value, key) {
            chatbot.inputConfig.cards.push(value);
            updateSessionStorage();
        }, chatbot);
    }

    if (response.files) {
        response.files.forEach(function (value, key) {
            chatbot.inputConfig.files.push(value);
            updateSessionStorage();
        }, chatbot);
    }

    _scrollToBottom();

    if (response.announce) {
        if (response.text !== undefined && response.text !== '') {
            appendAnnouncement(visibleAnnouncementText(response.text));
        }
        appendAnnouncement(labelsAnnouncement('Réponses suggérées', response.buttons));
        appendAnnouncement(labelsAnnouncement('Cartes', response.cards));
        appendAnnouncement(labelsAnnouncement('Envoi de fichier', response.files));
    }
}

function refreshBot(isAnotherConversation, announceWelcome = false) {
    chatbot.inputConfig = {
        modeTextarea: false,
        responseText: '',
        responsePattern: '',
        showRating: false,
        rating: 0,
        buttons: [],
        files: [],
        cards: [],
        cardIndex: 0,
        choiceDisplay: '',
        choiceActiveIndex: -1
    };
    chatbot.botConfig.error = false;
    chatbot.botConfig.convId = null;
    chatbot.botConfig.messages = [];
    chatbot.botConfig.rating = false;

    clearSessionStorage();

    if (!isAnotherConversation) {
        resetAnnouncements();
        startConversation(announceWelcome);
    }
}

function reinitInput() {
    chatbot.inputConfig.modeTextarea = false;
    chatbot.inputConfig.responsePattern = '';
    chatbot.inputConfig.responseText = '';
    chatbot.inputConfig.buttons = [];
    chatbot.inputConfig.cards = [];
    chatbot.inputConfig.files = [];
    chatbot.inputConfig.choiceDisplay = '';
    chatbot.inputConfig.choiceActiveIndex = -1;
    chatbot.botConfig.error = false;
    updateSessionStorage();
}

function addPopins() {
    const images = document.getElementsByClassName('imgClass');
    const htmls = document.getElementsByClassName('htmlClass');
    for (let i = 0; i < images.length; i++) {
        const img = images[i];
        if (!img.hasPopin) {
            img.addEventListener('click', function(e) {
                parent.postMessage({pictureModal: this.src}, '*');
            }, false);
            img.hasPopin = true;
        }
    }
    for (let j = 0; j < htmls.length; j++) {
        const html = htmls[j];
        if (!html.hasPopin) {
            html.addEventListener('click', function(e) {
                parent.postMessage({htmlModal: this.getAttribute('data-html')}, '*');
            }, false);
            html.hasPopin = true;
        }
    }
}

function applyAcceptNlu() {
    if (pendingAcceptNlu === null) {
        return;
    }
    const acceptNlu = pendingAcceptNlu;
    pendingAcceptNlu = null;
    const inputWillBeDisabled = !acceptNlu && !chatbot.botConfig.isEnded
        && chatbot.inputConfig.choiceDisplay !== 'select';
    if (inputWillBeDisabled && chatbot.$refs.input && document.activeElement === chatbot.$refs.input) {
        // Disabling the focused input would drop focus to body: move it to the first choice first.
        Vue.nextTick(() => {
            const firstChoice = document.querySelector('.docs-btn button');
            if (firstChoice) {
                firstChoice.focus();
            }
            chatbot.botConfig.acceptNlu = acceptNlu;
        });
    } else {
        chatbot.botConfig.acceptNlu = acceptNlu;
    }
}

function enableInputWhileProcessing() {
    if (!chatbot.botConfig.acceptNlu && !chatbot.customConfig.disableNlu) {
        chatbot.botConfig.acceptNlu = true;
        // Vue renders asynchronously: the input must be enabled now to receive focus synchronously.
        if (chatbot.$refs.input) {
            chatbot.$refs.input.disabled = false;
        }
    }
}

function focusInputIfActive(immediate = false) {
    const focus = () => {
        const inputDisabled = chatbot.botConfig.error
            || (chatbot.inputConfig.choiceDisplay !== 'select'
                && ((!chatbot.botConfig.acceptNlu && !chatbot.botConfig.isEnded) || chatbot.customConfig.disableNlu));
        const input = chatbot.$refs.input;
        if (chatbot.footerMenu === 'bot' && !inputDisabled
            && input && !input.disabled && document.activeElement !== input) {
            chatbot.focusInput();
        }
    };
    if (immediate) {
        focus();
    } else {
        Vue.nextTick(focus);
    }
}
