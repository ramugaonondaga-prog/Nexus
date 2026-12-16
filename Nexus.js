(function () {
    'use strict';

    if (window.Lampa && Lampa.Manifest) {
        Lampa.Manifest.plugins = Lampa.Manifest.plugins || [];
        Lampa.Manifest.plugins.push({
            type: 'other',
            version: '1.0.8',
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

        // Безопасный сбор раздач через jQuery ajaxSuccess и Lampa.Listener
        $(document).ajaxSuccess(function (event, xhr) {
            try {
                var json = xhr.responseJSON || JSON.parse(xhr.responseText);
                var list = Array.isArray(json) ? json : (json && Array.isArray(json.Results) ? json.Results : null);
                if (list) {
                    list.forEach(function (item) {
                        if (item && (item.MagnetUri || item.Link || item.magnet)) {
                            torrentsCache.push(item);
                        }
                    });
                }
            } catch (e) {}
        });

        Lampa.Listener.follow('torrent', function (e) {
            if (e.type === 'render' && e.item && e.element) {
                $(e.element).data('lampa_torrent_obj', e.item);
                torrentsCache.push(e.item);
            }
        });

        // Запоминаем карточку раздачи при наведении фокуса или мыши
        $(document).on('hover:focus mouseenter mousedown', '.torrent-item, .selector', function () {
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
            if (!card || !card.length) return null;

            // 1. Проверяем привязанные к элементу данные
            var directData = card.data('lampa_torrent_obj') || card.data('item') || card.data('json');
            if (directData && (directData.MagnetUri || directData.Link || directData.magnet)) {
                return directData;
            }

            // 2. Извлекаем название раздачи из карточки
            var rawTitle = card.find('.torrent-item__title').text().trim();
            if (!rawTitle) {
                var lines = card.text().split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
                rawTitle = lines[0] || '';
            }

            if (!rawTitle) return null;

            // 3. Ищем в кеше по названию
            var cleanCardTitle = rawTitle.replace(/\s+/g, ' ').toLowerCase();
            for (var i = torrentsCache.length - 1; i >= 0; i--) {
                var t = torrentsCache[i];
                var tTitle = (t.Title || t.title || '').replace(/\s+/g, ' ').toLowerCase();
                if (tTitle && (tTitle === cleanCardTitle || tTitle.indexOf(cleanCardTitle) !== -1 || cleanCardTitle.indexOf(tTitle) !== -1)) {
                    return t;
                }
            }

            return { _notFoundTitle: rawTitle };
        }

        var observer = new MutationObserver(function () {
            var selectBox = $('.selectbox');
            if (!selectBox.length) return;

            var itemsContainer = selectBox.find('.selectbox__content, .scroll__body').first();
            if (!itemsContainer.length || itemsContainer.find('.custom-send-player-item').length) return;

            var menuText = itemsContainer.text();
            if (menuText.indexOf('Мои торренты') === -1 && menuText.indexOf('Пометить') === -1) return;

            var currentCard = lastFocusedCard || $('.torrent-item.focus').first();

            var firstItem = itemsContainer.find('.selectbox-item').first();
            if (!firstItem.length) return;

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
                    var name = (matchedTorrent && matchedTorrent._notFoundTitle) || 'неизвестно';
                    Lampa.Noty.show('Не найдена magnet-ссылка для: ' + name);
                }
            });

            itemsContainer.prepend(newItem);
            if (Lampa.Controller && Lampa.Controller.enabled().name === 'select') {
                Lampa.Controller.collectionSet(itemsContainer);
                Lampa.Controller.collectionFocus(newItem[0], itemsContainer);
            }
        });

        observer.observe(document.body, { childList: true, subtree: true });
    }

    if (window.appready) startPlugin();
    else {
        Lampa.Listener.follow('app', function (e) {
            if (e.type === 'ready') startPlugin();
        });
    }
})();
