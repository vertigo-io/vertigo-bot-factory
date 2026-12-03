const sleep = function (milliseconds) {
    return new Promise(function (resolve) {
        setTimeout(resolve, milliseconds);
    });
};

const getUrlVars = function () {
    const vars = {};
    new URLSearchParams(window.location.search).forEach(function (value, key) {
        vars[key] = value;
    });
    return vars;
};


const urlVars = getUrlVars();
const _platformRunnerUrl = urlVars['runnerUrl'];
const _platformName = urlVars['botName'];
const _avatar = _platformRunnerUrl + '/static/chatbot/images/avatar/avatar.png';

const _platformBaseUrl = _platformRunnerUrl + '/api/platform-config';
const _botBaseUrl = _platformRunnerUrl + '/api/chatbot';
const _qAndABaseUrl = _platformRunnerUrl + '/api/qanda';
const _documentaryResourceBaseUrl = _platformRunnerUrl + '/api/docres';

const scanContextKeys = (context) => new Promise((res, rej) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = ({data}) => {
        channel.port1.close();
        if (data.error) {
            rej(data.error);
        } else {
            res(data.result);
        }
    };

    parent.postMessage({context: context}, '*', [channel.port2]);
});

window.addEventListener(
    'message',
    async function (event) {
        if (event.data === 'start') {
            await chatbot.initPlatform();
            chatbot.focusDialog();
        }
        if (event.data.sendTopic) {
            const button = chatbot.inputConfig.buttons.find((button) => button.payload === event.data.sendTopic.topic)
            if (chatbot.botConfig.convId !== undefined && button !== undefined) {
                chatbot.postAnswerBtn(button)
            }
        }
        if (event.data === 'clearSessionStorage') {
            sessionStorage.clear();
        } else if (event.data === 'refresh') {
            chatbot.refreshPlatform()
            console.log('refresh event')
        } else if (event.data === 'conversationExist') {
            parent.postMessage({conversationExist: sessionStorage.convId !== undefined}, '*');
        }
    });


const chatbotComponent = {
    data() {
        return {
            // config
            footerMenu: '',
            platformUrl: _platformBaseUrl,
            context: {},
            contextMap: {},
            platformName: _platformName,
            botStatusMessage: '',

            customConfig: {
                reinitializationButton: false,
                backgroundColor: 'grey',
                fontColor: 'black',
                secondaryBackgroundColor: '#ffffff',
                secondaryFontColor: '#000000',
                botMessageBackgroundColor: 'grey',
                botMessageFontColor: 'black',
                botMessageLinkColor: '-webkit-link',
                userMessageBackgroundColor: 'grey',
                userMessageFontColor: 'black',
                botRatingColor: '#ffeb3b',
                fontFamily: 'Arial, Helvetica, sans-serif',
                displayAvatar: true,
                disableNlu: false,
                chatbotDisplay: false,
                qandaDisplay: false,
                documentaryResourceDisplay: false
            },
            botConfig: {
                convId: null,
                botUrl: _botBaseUrl,
                devMode: false, // ##param.devMode##
                minTimeBetweenMessages: 1000,
                botAvatar: _avatar,
                isEnded: false,
                prevInputConfig: {},
                lastPayload: null,
                processing: false,
                acceptNlu: true,
                rating: false,
                ratingType: 'SIMPLE',
                error: false,
                messages: [],
                keepAction: false,
                lastUserInteraction: 0,
                watingMessagesStack: [],
            },
            // technique
            inputConfig: {
                // TODO, il exste d'autres modes, par ex email
                modeTextarea: false,
                responseText: '',
                responsePattern: '',
                showRating: false,
                rating: 0,
                buttons: [],
                cards: [],
                cardIndex: 0,
                files: [],
                choiceDisplay: '',
                choiceActiveIndex: -1
            },

            qAndAConfig: {
                qAndAUrl: _qAndABaseUrl,
                questionAnswerList: [],
                filteredQuestionAnswerList: [],
                expandedCategories: {},
                filterInput: '',
                selectedQuestion: null
            },
            documentaryResourceConfig: {
                documentaryResourceUrl: _documentaryResourceBaseUrl,
                documentaryResourceList: [],
                documentaryResourceFileBaseUrl: _documentaryResourceBaseUrl + '/getDocumentaryResourceFile?attId='
            },
            conversationResetMessage: ''
        }
    },
    computed: {
        questionCategories(){
            const categoryIndex = {};
            const questionCategories = [];
            this.qAndAConfig.filteredQuestionAnswerList.forEach(questionAnswer => {
                const categoryLabel = questionAnswer.catLabel || 'Sans catégorie';
                if (categoryIndex[categoryLabel] === undefined) {
                    categoryIndex[categoryLabel] = questionCategories.length;
                    questionCategories.push({
                        label: categoryLabel,
                        questions: []
                    });
                }
                questionCategories[categoryIndex[categoryLabel]].questions.push(questionAnswer);
            });
            return questionCategories;
        },
        qAndAStatusMessage(){
            if (this.qAndAConfig.filterInput === '') {
                return '';
            }
            const resultCount = this.qAndAConfig.filteredQuestionAnswerList.length;
            return resultCount + (resultCount === 1 ? ' résultat trouvé dans la FAQ.' : ' résultats trouvés dans la FAQ.');
        },
        filteredChoices() {
            if (this.inputConfig.choiceDisplay !== 'select') {
                return [];
            }
            const query = this.choiceQuery();
            if (query === '') {
                return this.inputConfig.buttons;
            }
            return this.inputConfig.buttons.filter(btn => this.choiceMatchesQuery(btn, query));
        },
        resolvedChoice() {
            if (this.inputConfig.choiceDisplay !== 'select') {
                return null;
            }
            const query = this.choiceQuery();
            if (query === '') {
                return null;
            }
            const exact = this.inputConfig.buttons.find(btn => this.choiceEqualsQuery(btn, query));
            if (exact) {
                return exact;
            }
            return this.filteredChoices.length === 1 ? this.filteredChoices[0] : null;
        },
        activeChoiceIndex() {
            const lastIndex = this.filteredChoices.length - 1;
            if (lastIndex < 0 || this.inputConfig.choiceActiveIndex < 0) {
                return -1;
            }
            return Math.min(this.inputConfig.choiceActiveIndex, lastIndex);
        },
        activeChoiceId() {
            if (this.activeChoiceIndex < 0) {
                return null;
            }
            return this.choiceOptionId(this.activeChoiceIndex);
        },
        isSendDisabled() {
            if (this.botConfig.processing) {
                return true;
            }
            if (this.inputConfig.choiceDisplay === 'select') {
                return !this.resolvedChoice;
            }
            return this.inputConfig.responseText.trim() === '';
        },
        choiceStatusMessage() {
            if (this.inputConfig.choiceDisplay !== 'select') {
                return '';
            }
            const selected = this.inputConfig.buttons.find(btn => this.isChoiceSelected(btn));
            if (selected) {
                return 'Valeur sélectionnée : ' + selected.label + '.';
            }
            const resultCount = this.filteredChoices.length;
            if (resultCount === 0) {
                return 'Aucune valeur ne correspond à la saisie.';
            }
            const browseHint = ' Utilisez les flèches haut et bas pour parcourir la liste.';
            if (resultCount === 1 && this.choiceQuery() !== '') {
                return 'Une seule valeur correspond : ' + this.filteredChoices[0].label + '.';
            }
            if (resultCount === 1) {
                return '1 valeur disponible.' + browseHint;
            }
            return resultCount + ' valeurs disponibles.' + browseHint;
        }
    },
    methods: {
        focusDialog() {
            this.$nextTick(() => {
                this.$refs.dialog.focus();
            });
        },

        handleDialogKeydown(event) {
            if (event.key === 'Escape') {
                event.preventDefault();
                this.minimize();
                return;
            }
            if (event.key !== 'Tab') {
                return;
            }

            const focusableElements = Array.from(this.$refs.dialog.querySelectorAll(
                'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), ' +
                'select:not([disabled]), [tabindex]:not([tabindex="-1"])'
            )).filter(element => element.offsetParent !== null);

            if (focusableElements.length === 0) {
                event.preventDefault();
                this.$refs.dialog.focus();
                return;
            }

            const firstElement = focusableElements[0];
            const lastElement = focusableElements[focusableElements.length - 1];
            if (event.shiftKey && document.activeElement === firstElement) {
                event.preventDefault();
                lastElement.focus();
            } else if (!event.shiftKey && document.activeElement === lastElement) {
                event.preventDefault();
                firstElement.focus();
            }
        },

        async initPlatform(){
            // waiting for the custom config to set the display params
            await this.initPlatformConfig()
            if(this.customConfig.chatbotDisplay) {startConversation(true)}
            if(this.customConfig.qandaDisplay) {initQAndA()}
            if(this.customConfig.documentaryResourceDisplay) {initDocumentaryResources()}
            this.initLayout()
        },

        async initPlatformConfig() {
            document.getElementById('page').style.visibility = 'visible';
            document.getElementById('loading').style.display = 'none';

            try {
                await axios.get(this.platformUrl + '/getCustomConfig').then(httpResponse => {
                    this.customConfig.reinitializationButton = httpResponse.data.reinitializationButton;
                    this.customConfig.backgroundColor = httpResponse.data.backgroundColor;
                    this.customConfig.fontColor = httpResponse.data.fontColor;
                    this.customConfig.secondaryBackgroundColor = httpResponse.data.secondaryBackgroundColor;
                    this.customConfig.secondaryFontColor = httpResponse.data.secondaryFontColor;
                    this.customConfig.botMessageBackgroundColor = httpResponse.data.botMessageBackgroundColor;
                    this.customConfig.botMessageFontColor = httpResponse.data.botMessageFontColor;
                    this.customConfig.botMessageLinkColor = httpResponse.data.botMessageLinkColor,
                    this.customConfig.userMessageBackgroundColor = httpResponse.data.userMessageBackgroundColor;
                    this.customConfig.userMessageFontColor = httpResponse.data.userMessageFontColor;
                    this.customConfig.botRatingColor = httpResponse.data.botRatingColor;
                    this.customConfig.fontFamily = httpResponse.data.fontFamily;
                    this.customConfig.displayAvatar = httpResponse.data.displayAvatar;
                    this.customConfig.disableNlu = httpResponse.data.disableNlu;
                    this.customConfig.chatbotDisplay = httpResponse.data.chatbotDisplay;
                    this.customConfig.qandaDisplay = httpResponse.data.qandaDisplay;
                    this.customConfig.documentaryResourceDisplay = httpResponse.data.documentaryResourceDisplay;
                    sessionStorage.setItem('customConfig', JSON.stringify(this.customConfig));
                });
            } catch (error) {
                console.error('Erreur lors de la récupération de la configuration du chatbot', error);
            }
            if (sessionStorage.contextMap) {
                this.contextMap = JSON.parse(sessionStorage.contextMap);
            } else {
                await axios.post(this.botConfig.botUrl + '/context').then(contextResponse => {
                    this.contextMap = contextResponse.data;
                    sessionStorage.setItem('contextMap', JSON.stringify(this.contextMap));
                });
            }
        },
        minimize() {
            parent.postMessage('Chatbot.minimize', '*');
        },

        refreshPlatform(fromUserAction = false){
            this.initPlatformConfig()
            if (this.footerMenu === 'bot') {
                if (fromUserAction) {
                    this.announceConversationReset()
                }
                refreshBot(false, fromUserAction)
            } else if (this.footerMenu === 'qAndA') {
                initQAndA();
            }
            if (this.customConfig.documentaryResourceDisplay) {
                initDocumentaryResources();
            }
        },

        announceConversationReset() {
            this.conversationResetMessage = 'Conversation réinitialisée';
            if (this._resetAnnouncementTimer) {
                clearTimeout(this._resetAnnouncementTimer);
            }
            this._resetAnnouncementTimer = setTimeout(() => {
                this.conversationResetMessage = '';
            }, 4000);
            this.$nextTick(() => {
                if (this.$refs.input) {
                    this.focusInput();
                }
            });
        },
        // Function to complete to switch to another bot
        changeLocal(locale) {
            //todo : change url bot to simulate language change
        },

        initLayout(){
            // On start, if there is only the Q&A on, we show it. Otherwise, we open on the chatbot by default
            if (this.customConfig.qandaDisplay && !this.customConfig.chatbotDisplay){
                this.footerMenu = 'qAndA'
            } else {
                this.footerMenu = 'bot'
            }
        },

        footerMenuChange(menuValue) {
            this.footerMenu = menuValue
            if(menuValue === 'qAndA'){
                initQAndA();
            }
            if(menuValue === 'bot'){
                this.$nextTick(() => {
                    // instant scroll to bottom of the bot layout when clicking on 'bot' menu
                    _scrollToBottom();
                    // if a question/answer is open when clicking on 'bot' menu, it closes it
                    this.qAndAConfig.selectedQuestion = null;
                });
            }
            // always refresh documentaryResources on tab change if visible
            if (this.customConfig.documentaryResourceDisplay) {
                initDocumentaryResources();
            }
        },
        
        focusInput() {
            this.$refs.input.focus();
        },

        normalizeChoiceText(value) {
            return (value || '').toString().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
        },

        choiceQuery() {
            return this.normalizeChoiceText(this.inputConfig.responseText);
        },

        choiceOptionId(index) {
            return 'chatbot-choice-' + index;
        },

        choiceMatchesQuery(btn, query) {
            return this.normalizeChoiceText(btn.label).includes(query)
                || this.normalizeChoiceText(btn.payload).includes(query);
        },

        choiceEqualsQuery(btn, query) {
            return this.normalizeChoiceText(btn.label) === query
                || this.normalizeChoiceText(btn.payload) === query;
        },

        isSameChoice(choice, btn) {
            return choice === btn || (choice.label === btn.label && choice.payload === btn.payload);
        },

        resetActiveChoiceIndex() {
            this.inputConfig.choiceActiveIndex = this.filteredChoices.length > 0 ? 0 : -1;
        },

        updateChoiceFilterText(nextText) {
            this.inputConfig.responseText = nextText;
            this.resetActiveChoiceIndex();
            this.focusInput();
        },

        onMessageEnter() {
            if (this.botConfig.processing) {
                return;
            }
            if (this.inputConfig.responseText.trim() !== '') {
                this.postAnswerText(false);
            }
        },

        onMessageSend() {
            if (this.botConfig.processing) {
                return;
            }
            if (this.inputConfig.choiceDisplay === 'select') {
                this.submitFilteredChoice();
                return;
            }
            this.postAnswerText(false);
        },

        selectChoice(btn) {
            this.inputConfig.responseText = btn.label;
            this.inputConfig.choiceActiveIndex = this.filteredChoices.findIndex(choice => this.isSameChoice(choice, btn));
            this.focusInput();
            this.$nextTick(() => {
                this.inputConfig.responseText = btn.label;
            });
        },

        onChoiceFilterInput() {
            this.$nextTick(() => {
                this.resetActiveChoiceIndex();
            });
        },

        isChoiceSelected(btn) {
            const query = this.choiceQuery();
            return query !== '' && this.normalizeChoiceText(btn.label) === query;
        },

        focusChoice(index) {
            const lastIndex = this.filteredChoices.length - 1;
            if (lastIndex < 0) {
                return;
            }
            this.inputConfig.choiceActiveIndex = Math.max(0, Math.min(index, lastIndex));
            this.$nextTick(() => {
                const option = document.getElementById(this.choiceOptionId(this.inputConfig.choiceActiveIndex));
                if (option) {
                    option.focus();
                }
            });
        },

        onChoiceInputKeydown(event) {
            if (this.filteredChoices.length === 0) {
                return;
            }
            if (event.key === 'ArrowDown') {
                event.preventDefault();
                this.focusChoice(this.activeChoiceIndex);
            } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                this.focusChoice(this.filteredChoices.length - 1);
            }
        },

        onChoiceKeydown(event, index, btn) {
            switch (event.key) {
                case 'ArrowDown':
                    event.preventDefault();
                    this.focusChoice(index + 1);
                    break;
                case 'ArrowUp':
                    event.preventDefault();
                    if (index === 0) {
                        this.focusInput();
                    } else {
                        this.focusChoice(index - 1);
                    }
                    break;
                case 'Home':
                    event.preventDefault();
                    this.focusChoice(0);
                    break;
                case 'End':
                    event.preventDefault();
                    this.focusChoice(this.filteredChoices.length - 1);
                    break;
                case 'Enter':
                case ' ':
                    event.preventDefault();
                    event.stopPropagation();
                    this.selectChoice(btn);
                    break;
                case 'Escape':
                    event.preventDefault();
                    event.stopPropagation();
                    this.focusInput();
                    break;
                default:
                    this.onChoiceCharacter(event);
            }
        },

        onChoiceCharacter(event) {
            if (event.ctrlKey || event.metaKey || event.altKey) {
                return;
            }
            if (event.key === 'Backspace') {
                event.preventDefault();
                this.updateChoiceFilterText(this.inputConfig.responseText.slice(0, -1));
                return;
            }
            if (event.key.length === 1) {
                event.preventDefault();
                this.updateChoiceFilterText(this.inputConfig.responseText + event.key);
            }
        },

        submitFilteredChoice() {
            if (this.botConfig.processing) {
                return;
            }
            if (this.resolvedChoice) {
                this.postAnswerBtn(this.resolvedChoice);
            }
        },

        askBot(value, label, isButton, fileContent, fileName, rating) {
            // Move focus before reinitInput() removes the focused button, otherwise it falls back to body.
            enableInputWhileProcessing();
            focusInputIfActive(true);
            chatbot.botConfig.prevInputConfig = JSON.parse(JSON.stringify(chatbot.inputConfig));
            reinitInput();
            focusInputIfActive();
            chatbot.botConfig.lastPayload = value;
            chatbot.botConfig.processing = true;

            chatbot.botConfig.lastUserInteraction = Date.now();
            let botInput;
            if (fileContent) {
                botInput = {
                    message: null,
                    metadatas: {context: chatbot.context, payload: value, filecontent: fileContent, filename: fileName}
                };
            } else if (isButton) {
                botInput = {message: null, metadatas: {context: chatbot.context, payload: value, text: label}};
            } else {
                botInput = {message: value, metadatas: {context: chatbot.context}};
            }
            if (rating) {
                botInput.metadatas.rating = value
                if (chatbot.botConfig.ratingType === 'SIMPLE') {
                    botInput.message = null
                }
            }
            return axios.post(chatbot.botConfig.botUrl + '/talk/' + chatbot.botConfig.convId, botInput)
                .then(httpResponse => {
                    _handleResponse(httpResponse, false, true);
                }).catch(
                    () => {
                        // error
                        chatbot.botConfig.error = true;

                        chatbot.botConfig.processing = false;
                        _scrollToBottom();
                        announceBotMessage('Une erreur est survenue lors de l\'envoi du message');
                        this.$nextTick(() => {
                            if (this.$refs.retryButton) {
                                this.$refs.retryButton.$el.focus();
                            }
                        });
                    });

        },

        postAnswerText(isRating) {
            let sanitizedString = '';
            if (isRating) {
                sanitizedString = chatbot.inputConfig.rating.toString();
                chatbot.inputConfig.showRating = false;
                chatbot.botConfig.messages.push({
                    text: null,
                    rating: true,
                    sent: true,
                    bgColor: 'primary',
                    textColor: 'white'
                });

            } else {
                sanitizedString = DOMPurify.sanitize(chatbot.inputConfig.responseText.trim()
                    .replace(/(?:\r\n|\r|\n)/g, '<br>'));
                chatbot.botConfig.messages.push({
                    text: sanitizedString !== '' ? [sanitizedString] : null,
                    rating: isRating,
                    sent: true,
                    bgColor: 'primary',
                    textColor: 'white'
                });
            }
            updateSessionStorage();

            _scrollToBottom();

            const response = chatbot.inputConfig.responsePattern === '' ? sanitizedString.replace(/(")/g, '"')
                : chatbot.inputConfig.responsePattern.replace('#', sanitizedString.replace(/(")/g, '\\"'));
            this.askBot(response, null, false, null, null, isRating);
        },

        postAnswerBtn(btn) {
            if (chatbot.botConfig.processing) {
                return;
            }
            chatbot.botConfig.messages.push({
                text: [DOMPurify.sanitize(btn.label)],
                sent: true,
                bgColor: 'primary',
                textColor: 'white'
            });

            updateSessionStorage();

            _scrollToBottom();

            if (btn.url !== undefined) {
                const link = document.createElement('a');
                link.href = btn.url;
                if (btn.newTab) {
                    link.target = '_blank';
                } else {
                    link.target = '_top';
                }
                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);
            }
            this.askBot(btn.payload, btn.label, true, null, null, chatbot.botConfig.rating);
        },

        fileUpload(btn, index) {
            const file = document.getElementById('file_' + index).files[0];
            if (!file) {
                return;
            }
            const reader = new FileReader();
            reader.onload = (evt) => {
                this.askBot(btn.payload, null, false, evt.target.result, file.name, false);
            };
            reader.readAsDataURL(file);
        },

        formatMessageTexts(texts) {
            return (texts || []).map(text => this.formatQuestionAnswerText(text));
        },

        formatQuestionAnswerText(answer) {
            const container = document.createElement('div');
            container.innerHTML = answer || '';
            const blockTags = new Set([
                'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DIV', 'DL', 'FIELDSET',
                'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4',
                'H5', 'H6', 'HEADER', 'HR', 'MAIN', 'NAV', 'OL', 'P', 'PRE',
                'SECTION', 'TABLE', 'UL'
            ]);
            const meaningfulTags = new Set([
                'IMG', 'SVG', 'VIDEO', 'AUDIO', 'IFRAME', 'HR', 'TABLE', 'UL', 'OL', 'A'
            ]);

            const isVisuallyEmpty = node => {
                if (node.nodeType === Node.TEXT_NODE) {
                    return node.textContent.replace(/\u00a0/g, ' ').trim() === '';
                }
                if (node.nodeType !== Node.ELEMENT_NODE) {
                    return true;
                }
                if (node.tagName === 'BR') {
                    return true;
                }
                if (meaningfulTags.has(node.tagName)) {
                    return false;
                }
                return Array.from(node.childNodes).every(isVisuallyEmpty);
            };

            const wrapInlineContent = element => {
                let paragraph = null;
                Array.from(element.childNodes).forEach(child => {
                    const isText = child.nodeType === Node.TEXT_NODE;
                    const isInlineElement = child.nodeType === Node.ELEMENT_NODE
                        && !blockTags.has(child.tagName);

                    if (!isText && !isInlineElement) {
                        paragraph = null;
                        return;
                    }
                    if (isVisuallyEmpty(child) && paragraph === null) {
                        child.remove();
                        return;
                    }
                    if (paragraph === null) {
                        paragraph = document.createElement('p');
                        element.insertBefore(paragraph, child);
                    }
                    paragraph.appendChild(child);
                });
            };

            const normalizeDiv = div => {
                Array.from(div.children)
                    .filter(child => child.tagName === 'DIV')
                    .forEach(normalizeDiv);

                if (!div.parentNode) {
                    return;
                }
                if (isVisuallyEmpty(div)) {
                    div.remove();
                    return;
                }

                const hasBlockChild = Array.from(div.children)
                    .some(child => blockTags.has(child.tagName));
                if (!hasBlockChild) {
                    const paragraph = document.createElement('p');
                    Array.from(div.attributes).forEach(attribute =>
                        paragraph.setAttribute(attribute.name, attribute.value));
                    while (div.firstChild) {
                        paragraph.appendChild(div.firstChild);
                    }
                    div.replaceWith(paragraph);
                } else {
                    wrapInlineContent(div);
                    div.replaceWith(...div.childNodes);
                }
            };

            Array.from(container.children)
                .filter(child => child.tagName === 'DIV')
                .forEach(normalizeDiv);
            wrapInlineContent(container);
            Array.from(container.querySelectorAll('p'))
                .filter(isVisuallyEmpty)
                .forEach(paragraph => paragraph.remove());
            return container.innerHTML;
        },

        filterQuestionsAnswers(){
            const filterInput = chatbot.qAndAConfig.filterInput.toLowerCase();
            if (filterInput !== ''){
                chatbot.qAndAConfig.filteredQuestionAnswerList = chatbot.qAndAConfig.questionAnswerList.filter(questionAnswer =>
                    (questionAnswer.question || '').toLowerCase().includes(filterInput)
                    || (questionAnswer.answer || '').toLowerCase().includes(filterInput));
                chatbot.qAndAConfig.expandedCategories = {};
                this.questionCategories.forEach(questionCategory => {
                    chatbot.qAndAConfig.expandedCategories[questionCategory.label] = true;
                });
            }else{
                chatbot.qAndAConfig.filteredQuestionAnswerList = chatbot.qAndAConfig.questionAnswerList;
                chatbot.qAndAConfig.expandedCategories = {};
            }
        },

        setCategoryExpanded(categoryLabel, value){
            chatbot.qAndAConfig.expandedCategories[categoryLabel] = value;
        },

        selectQuestion(selected){
            chatbot.qAndAConfig.selectedQuestion = selected;
            // Track Q&A click for analytics
            this.trackQuestionAnswerClick(selected.qaId, selected.question, selected.catLabel);
        },

        trackDocumentaryResourceClick(dreId, title, dreTypeCd) {
            trackDocumentaryResourceClick(dreId, title, dreTypeCd);
        },

        /**
         * Track a question/answer click for analytics purposes
         * 
         * @param {number} qaId - Question/Answer ID
         * @param {string} question - Question text
         * @param {string} catLabel - Category label
         */
        trackQuestionAnswerClick(qaId, question, catLabel) {
            trackQuestionAnswerClick(qaId, question, catLabel);
        }
    }
};

const { createApp } = Vue;
const chatbotApp = createApp(chatbotComponent);

chatbotApp.use(Quasar);
document.documentElement.lang = 'fr';

const chatbot = chatbotApp.mount("#q-app");


function _scrollToBottom() {
    const scrollHeight = chatbot.$refs.scroller.$el.children[0].children[0].scrollHeight; // workaround
    chatbot.$refs.scroller.setScrollPosition('vertical', scrollHeight, 400);
}
