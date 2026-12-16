(function () {
    'use strict';

    function startPlugin() {
        if (window.plugin_export_magnet_ready) return;
        window.plugin_export_magnet_ready = true;

        var torrentsCache = [];

        function collectTorrents(data) {
            try {
                var json = typeof data === 'string' ? JSON.parse(data) : data;
                var list = null;
                if (Array.isArray(json)) list = json;
                else if (json && Array.isArray(json.Results)) list = json.Results;
                else if (json && Array.isArray(json.results)) list = json.results;
                else if (json && Array.isArray(json.torrents)) list = json.torrents;

                if (list) {
                    list.forEach(function (item) {
                        if (item && (item.MagnetUri || item.Link || item.magnet)) {
                            torrentsCache.push(item);
                        }
                    });
                }
            } catch (e) {}
        }

        // 1. Перехват jQuery.ajax
        $(document).ajaxSuccess(function (event, xhr) {
            collectTorrents(xhr.responseJSON || xhr.responseText);
        });

        // 2. Безопасный перехват XMLHttpRequest (для повторных запросов парсера без перезагрузки)
        try {
            var origSend = XMLHttpRequest.prototype.send;
            XMLHttpRequest.prototype.send = function () {
                this.addEventListener('load', function () {
                    try {
                        if (this.responseText && (this.responseText.indexOf('MagnetUri') !== -1 || this.responseText.indexOf('magnet:?') !== -1)) {
                            collectTorrents(this.responseText);
                        }
                    } catch (e) {}
                });
                return origSend.apply(this, arguments);
            };
        } catch (e) {}

        // 3. Безопасный перехват fetch
        try {
            if (window.fetch) {
                var origFetch = window.fetch;
                window.fetch = function () {
                    return origFetch.apply(this, arguments).then(function (response) {
                        try {
                            var clone = response.clone();
                            clone.text().then(function (text) {
                                if (text && (text.indexOf('MagnetUri') !== -1 || text.indexOf('magnet:?') !== -1)) {
                                    collectTorrents(text);
                                }
                            }).catch(function () {});
                        } catch (e) {}
                        return response;
                    });
                };
            }
        } catch (e) {}

        function getTorrServerUrl() {
            var url = Lampa.Storage.field('torrserver_url');
            var use_two = Lampa.Storage.field('torrserver_use_link') === 'two';
            if (use_two && Lampa.Storage.field('torrserver_url_two')) {
                url = Lampa.Storage.field('torrserver_url_two');
            }
            if (!url) return '';
            if (url.indexOf('http') !== 0) url = 'http://' + url;
            return url.replace(/\/+$/, '');
        }

        function getAuthHeaders() {
            var headers = { 'Content-Type': 'application/json' };
            if (Lampa.Storage.field('torrserver_auth')) {
                var login = Lampa.Storage.field('torrserver_login') || '';
                var pass = Lampa.Storage.field('torrserver_password') || '';
                headers['Authorization'] = 'Basic ' + btoa(login + ':' + pass);
            }
            return headers;
        }

        function sendMagnetAndPlay(element) {
            var tsUrl = getTorrServerUrl();
            if (!tsUrl) {
                Lampa.Noty.show('Не указан адрес TorrServer в настройках Lampa');
                return;
            }

            var magnet = element.MagnetUri || element.Link || element.magnet;
            if (!magnet) {
                Lampa.Noty.show('У этой раздачи не найдена magnet-ссылка');
                return;
            }

            Lampa.Noty.show('Отправка: ' + (element.Title || element.title || ''));

            var payload = {
                action: 'add',
                link: magnet,
                title: element.Title || element.title || 'Lampa Temp Stream',
                poster: element.Poster || element.poster || '',
                save_to_db: false
            };

            $.ajax({
                url: tsUrl + '/torrents',
                type: 'POST',
                data: JSON.stringify(payload),
                headers: getAuthHeaders(),
                timeout: 15000,
                success: function (res) {
                    var data = typeof res === 'string' ? JSON.parse(res) : res;
                    var hash = data.hash;

                    if (!hash) {
                        Lampa.Noty.show('TorrServer не вернул хеш торрента');
                        return;
                    }

                    var playlistUrl = tsUrl + '/stream/playlist.m3u?link=' + hash + '&m3u';
                    Lampa.Player.play({
                        title: element.Title || element.title || 'Плейлист TorrServer',
                        url: playlistUrl
                    });
                },
                error: function (xhr, status) {
                    Lampa.Noty.show('Ошибка TorrServer (' + status + ')');
                }
            });
        }

        // Берем карточку строго из последнего (текущего) активного экрана .activity--active
        function getActiveTorrentCard() {
            var activeActivity = $('.activity--active').last();
            if (activeActivity.length) {
                var card = activeActivity.find('.torrent-item.focus').first();
                if (!card.length) card = activeActivity.find('.torrent-item:hover').first();
                if (!card.length) card = activeActivity.find('.selector.focus').first();
                if (card.length) return card;
            }
            return $('.torrent-item.focus').last();
        }

        function findTorrentForCard(card) {
            if (!card || !card.length) return null;

            var rawTitle = card.find('.torrent-item__title').text().trim();
            if (!rawTitle) {
                var lines = card.text().split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
                rawTitle = lines[0] || '';
            }
            if (!rawTitle) return null;

            var cleanCardTitle = rawTitle.replace(/\s+/g, ' ').toLowerCase();

            // Ищем с конца массива (самые свежие раздачи)
            for (var i = torrentsCache.length - 1; i >= 0; i--) {
                var t = torrentsCache[i];
                var tTitle = (t.Title || t.title || '').replace(/\s+/g, ' ').toLowerCase();
                if (tTitle && (tTitle === cleanCardTitle || tTitle.indexOf(cleanCardTitle) !== -1 || cleanCardTitle.indexOf(tTitle) !== -1)) {
                    return t;
                }
            }

            return { _notFoundTitle: rawTitle };
        }

        setInterval(function () {
            var selectBox = $('.selectbox');
            if (!selectBox.length) return;

            var itemsContainer = selectBox.find('.selectbox__content, .scroll__body').first();
            if (!itemsContainer.length || itemsContainer.find('.custom-send-player-item').length) return;

            var menuText = itemsContainer.text();
            if (menuText.indexOf('Мои торренты') === -1 && menuText.indexOf('Пометить') === -1) return;

            var firstItem = itemsContainer.find('.selectbox-item').first();
            if (!firstItem.length) return;

            // Фиксируем карточку с текущего активного экрана в момент открытия меню
            var currentCard = getActiveTorrentCard();

            var newItem = firstItem.clone();
            newItem.addClass('custom-send-player-item').removeClass('focus');
            newItem.find('.selectbox-item__title').text('Отправить ссылку на плеер');

            var sub = newItem.find('.selectbox-item__subtitle');
            if (sub.length) {
                sub.text('Временный magnet в TorrServer → плейлист в плеер');
            } else {
                newItem.append('<div class="selectbox-item__subtitle">Временный magnet в TorrServer → плейлист в плеер</div>');
            }

            newItem.on('hover:enter click', function (e) {
                e.preventDefault();
                e.stopPropagation();

                Lampa.Select.close();

                var targetCard = currentCard && currentCard.length ? currentCard : getActiveTorrentCard();
                var matchedTorrent = findTorrentForCard(targetCard);

                if (matchedTorrent && !matchedTorrent._notFoundTitle) {
                    sendMagnetAndPlay(matchedTorrent);
                } else {
                    var info = matchedTorrent ? matchedTorrent._notFoundTitle : 'карточка не определена';
                    Lampa.Noty.show('Не найдена magnet для: ' + info);
                }
            });

            itemsContainer.prepend(newItem);
            if (Lampa.Controller && Lampa.Controller.enabled().name === 'select') {
                Lampa.Controller.collectionSet(itemsContainer);
                Lampa.Controller.collectionFocus(newItem[0], itemsContainer);
            }
        }, 250);
    }

    if (window.appready) startPlugin();
    else {
        Lampa.Listener.follow('app', function (e) {
            if (e.type === 'ready') startPlugin();
        });
    }
})();
