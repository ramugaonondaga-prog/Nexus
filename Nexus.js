(function () {
    'use strict';

    function startPlugin() {
        if (window.plugin_export_magnet_ready) return;
        window.plugin_export_magnet_ready = true;

        var interceptedMode = false;
        var activeCardElement = null;

        // Перехватываем Lampa.Torrent.start — Lampa сама передает сюда реальный объект раздачи с MagnetUri!
        if (window.Lampa && Lampa.Torrent && Lampa.Torrent.start) {
            var origTorrentStart = Lampa.Torrent.start;
            Lampa.Torrent.start = function (element, movie) {
                if (interceptedMode) {
                    interceptedMode = false;
                    sendMagnetAndPlay(element);
                    return;
                }
                return origTorrentStart.apply(this, arguments);
            };
        }

        // Запоминаем карточку, на которой вызвано меню
        $(document).on('mousedown contextmenu hover:long hover:focus keydown', '.torrent-item', function () {
            if ($('.selectbox').length) return;
            activeCardElement = $(this);
        });

        // Поиск magnet-ссылки напрямую в скрытых свойствах DOM-элемента карточки
        function extractMagnetFromDOM(card) {
            if (!card || !card.length) return null;
            var el = card[0];

            // 1. Проверяем jQuery data
            var jqData = card.data();
            if (jqData) {
                for (var k in jqData) {
                    var val = jqData[k];
                    if (val && typeof val === 'object' && (val.MagnetUri || val.Link || val.magnet)) {
                        return val;
                    }
                }
            }

            // 2. Проверяем собственные свойства DOM-узла (jQuery cache / custom props)
            var keys = Object.keys(el);
            for (var i = 0; i < keys.length; i++) {
                var prop = el[keys[i]];
                if (prop && typeof prop === 'object') {
                    if (prop.MagnetUri || prop.Link || prop.magnet) return prop;
                    for (var subKey in prop) {
                        var subVal = prop[subKey];
                        if (subVal && typeof subVal === 'object' && (subVal.MagnetUri || subVal.Link || subVal.magnet)) {
                            return subVal;
                        }
                    }
                }
            }
            return null;
        }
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
            var headers = {};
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

            var title = element.Title || element.title || 'Плейлист TorrServer';
            Lampa.Noty.show('Запуск: ' + title);

            var playlistUrl = tsUrl + '/stream/playlist.m3u?link=' + encodeURIComponent(magnet) + '&m3u&save=false&_t=' + Date.now();

            $.ajax({
                url: playlistUrl,
                type: 'GET',
                headers: getAuthHeaders(),
                timeout: 20000,
                success: function (m3uContent) {
                    if (!m3uContent || m3uContent.indexOf('#EXTM3U') === -1) {
                        Lampa.Noty.show('TorrServer вернул пустой плейлист');
                        return;
                    }

                    var blob = new Blob([m3uContent], { type: 'audio/x-mpegurl;charset=utf-8' });
                    var blobUrl = URL.createObjectURL(blob);
                    var a = document.createElement('a');
                    a.href = blobUrl;
                    a.download = 'lampa_' + Date.now() + '.m3u';
                    document.body.appendChild(a);
                    a.click();
                    document.body.removeChild(a);

                    setTimeout(function () {
                        URL.revokeObjectURL(blobUrl);
                    }, 10000);
                },
                error: function (xhr, status) {
                    Lampa.Noty.show('Ошибка TorrServer (' + status + ')');
                }
            });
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

            var cardToProcess = activeCardElement || $('.torrent-item.focus').last();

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

                // 1. Пробуем достать объект раздачи прямо из свойств карточки
                var directObj = extractMagnetFromDOM(cardToProcess);
                if (directObj) {
                    sendMagnetAndPlay(directObj);
                    return;
                }

                // 2. Если в свойствах нет — включаем перехват Lampa.Torrent.start и имитируем вход в карточку
                if (cardToProcess && cardToProcess.length) {
                    interceptedMode = true;
                    cardToProcess.trigger('hover:enter');
                    setTimeout(function () {
                        interceptedMode = false;
                    }, 1500);
                } else {
                    Lampa.Noty.show('Не удалось определить выбранную карточку');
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
