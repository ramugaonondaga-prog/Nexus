(function () {
    'use strict';

    function startPlugin() {
        if (window.plugin_export_magnet_ready) return;
        window.plugin_export_magnet_ready = true;

        var interceptActive = false;
        var interceptTimeout = null;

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

        function fetchAndOpenM3U(hash, title) {
            var tsUrl = getTorrServerUrl();
            var playlistUrl = tsUrl + '/stream/playlist.m3u?link=' + hash + '&m3u&_t=' + Date.now();

            Lampa.Noty.show('3. Скачивание M3U: ' + (title || hash));

            $.ajax({
                url: playlistUrl,
                type: 'GET',
                headers: getAuthHeaders(),
                timeout: 15000,
                success: function (m3uContent) {
                    if (!m3uContent || m3uContent.indexOf('#EXTM3U') === -1) {
                        Lampa.Noty.show('Ошибка: TorrServer вернул пустой M3U');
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
                    Lampa.Noty.show('Ошибка получения M3U: ' + status);
                }
            });
        }

        // Перехватываем встроенный метод Lampa.Torserver.add
        if (window.Lampa && Lampa.Torserver && typeof Lampa.Torserver.add === 'function') {
            var origTorserverAdd = Lampa.Torserver.add;
            Lampa.Torserver.add = function (data, call, error) {
                if (interceptActive && data) {
                    interceptActive = false;
                    clearTimeout(interceptTimeout);

                    // Делаем торрент временным
                    data.save_to_db = false;
                    Lampa.Noty.show('2. Перехвачен magnet: ' + (data.title || 'без названия'));

                    var wrappedCall = function (res) {
                        if (res && res.hash) {
                            fetchAndOpenM3U(res.hash, data.title);
                        } else {
                            Lampa.Noty.show('Ошибка: TorrServer не вернул hash');
                        }
                        if (typeof call === 'function') call.apply(this, arguments);
                    };

                    return origTorserverAdd.call(this, data, wrappedCall, error);
                }
                return origTorserverAdd.apply(this, arguments);
            };
        }
        setInterval(function () {
            var selectBox = $('.selectbox');
            if (!selectBox.length) return;

            var itemsContainer = selectBox.find('.selectbox__content, .scroll__body').first();
            if (!itemsContainer.length || itemsContainer.find('.custom-send-player-item').length) return;

            var addTorrentsItem = null;
            itemsContainer.find('.selectbox-item').each(function () {
                var txt = $(this).text();
                if (txt.indexOf('Мои торренты') !== -1 && txt.indexOf('Удалить') === -1) {
                    addTorrentsItem = $(this);
                }
            });

            if (!addTorrentsItem || !addTorrentsItem.length) return;

            var newItem = addTorrentsItem.clone();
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

                Lampa.Noty.show('1. Нажата кнопка, вызываем Мои торренты...');

                interceptActive = true;
                clearTimeout(interceptTimeout);
                interceptTimeout = setTimeout(function () {
                    if (interceptActive) {
                        interceptActive = false;
                        Lampa.Noty.show('Таймаут: Lampa.Torserver.add не вызвался');
                    }
                }, 4000);

                // Пробуем вызвать событие выбора на штатном пункте
                addTorrentsItem.trigger('hover:enter');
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
