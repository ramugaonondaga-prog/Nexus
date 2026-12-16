(function () {
    'use strict';

    if (window.Lampa && Lampa.Manifest) {
        Lampa.Manifest.plugins = Lampa.Manifest.plugins || [];
        Lampa.Manifest.plugins.push({
            type: 'other',
            version: '1.0.9',
            name: 'ExportMagnet',
            description: 'Отправка временного magnet в TorrServer и запуск плейлиста',
            component: 'export_magnet'
        });
    }

    function startPlugin() {
        if (window.plugin_send_to_player_ready) return;
        window.plugin_send_to_player_ready = true;

        var torrentsCache = [];
        var lastFocusedCard = null;

        function extractTorrentsFromData(data) {
            try {
                var json = typeof data === 'string' ? JSON.parse(data) : data;
                var list = null;
                if (Array.isArray(json)) list = json;
                else if (json && Array.isArray(json.Results)) list = json.Results;
                else if (json && Array.isArray(json.results)) list = json.results;
                else if (json && Array.isArray(json.torrents)) list = json.torrents;

                if (list) {
                    list.forEach(function (item) {
                        if (item && (item.MagnetUri || item.Link || item.magnet || item.url)) {
                            torrentsCache.push(item);
                        }
                    });
                }
            } catch (e) {}
        }

        // Перехват Lampa.Reguest (используется в стандартном модуле и в freebie.tom.ru/torrents.js)
        if (window.Lampa && Lampa.Reguest) {
            var origSilent = Lampa.Reguest.prototype.silent;
            Lampa.Reguest.prototype.silent = function (url, oncomplite, onerror, post, params) {
                var wrappedSuccess = function (data) {
                    extractTorrentsFromData(data);
                    if (typeof oncomplite === 'function') oncomplite.apply(this, arguments);
                };
                return origSilent.call(this, url, wrappedSuccess, onerror, post, params);
            };

            var origNative = Lampa.Reguest.prototype.native;
            Lampa.Reguest.prototype.native = function (url, oncomplite, onerror, post, params) {
                var wrappedSuccess = function (data) {
                    extractTorrentsFromData(data);
                    if (typeof oncomplite === 'function') oncomplite.apply(this, arguments);
                };
                return origNative.call(this, url, wrappedSuccess, onerror, post, params);
            };
        }

        // Дополнительный перехват jQuery.ajax
        $(document).ajaxSuccess(function (event, xhr) {
            extractTorrentsFromData(xhr.responseJSON || xhr.responseText);
        });

        // Запоминаем карточку раздачи при наведении фокуса или мыши
        $(document).on('hover:focus mouseenter mousedown keydown', '.torrent-item, .selector', function () {
            var el = $(this);
            if (el.hasClass('torrent-item') || el.find('.torrent-item__title').length) {
                lastFocusedCard = el;
            }
        });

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

            var magnet = element.MagnetUri || element.Link || element.magnet || element.url;
            if (!magnet) {
                Lampa.Noty.show('У этой раздачи не найдена magnet-ссылка');
                return;
            }

            Lampa.Noty.show('Отправка временного magnet в TorrServer...');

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
                    Lampa.Noty.show('Передача плейлиста в плеер...');

                    Lampa.Player.play({
                        title: element.Title || element.title || 'Плейлист TorrServer',
                        url: playlistUrl
                    });
                },
                error: function (xhr, status) {
                    Lampa.Noty.show('Ошибка подключения к TorrServer (' + status + ')');
                }
            });
        }

        function findTorrentForCard(card) {
            var target = card && card.length ? card : $('.torrent-item.focus').first();
            if (!target.length) return null;

            // Извлекаем название раздачи из карточки
            var rawTitle = target.find('.torrent-item__title').text().trim();
            if (!rawTitle) {
                var lines = target.text().split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
                rawTitle = lines[0] || '';
            }

            if (!rawTitle) return null;

            var cleanCardTitle = rawTitle.replace(/\s+/g, ' ').toLowerCase();
            for (var i = torrentsCache.length - 1; i >= 0; i--) {
                var t = torrentsCache[i];
                var tTitle = (t.Title || t.title || '').replace(/\s+/g, ' ').toLowerCase();
                if (tTitle && (tTitle === cleanCardTitle || tTitle.indexOf(cleanCardTitle) !== -1 || cleanCardTitle.indexOf(tTitle) !== -1)) {
                    return t;
                }
            }

            return { _notFoundTitle: rawTitle, _cacheCount: torrentsCache.length };
        }

        // Регулярная проверка открытого меню "Действие" (устойчива к перерисовке списка)
        setInterval(function () {
            var selectBox = $('.selectbox');
            if (!selectBox.length) return;

            var itemsContainer = selectBox.find('.selectbox__content, .scroll__body').first();
            if (!itemsContainer.length) return;

            if (itemsContainer.find('.custom-send-player-item').length) return;

            var menuText = itemsContainer.text();
            if (menuText.indexOf('Мои торренты') === -1 && menuText.indexOf('Пометить') === -1) return;

            var firstItem = itemsContainer.find('.selectbox-item').first();
            if (!firstItem.length) return;

            var currentCard = lastFocusedCard || $('.torrent-item.focus').first();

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

                var matchedTorrent = findTorrentForCard(currentCard);
                if (matchedTorrent && !matchedTorrent._notFoundTitle) {
                    sendMagnetAndPlay(matchedTorrent);
                } else {
                    var info = matchedTorrent ? (matchedTorrent._notFoundTitle + ' (в кеше: ' + matchedTorrent._cacheCount + ')') : 'карточка не найдена';
                    Lampa.Noty.show('Не найдена magnet: ' + info);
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

