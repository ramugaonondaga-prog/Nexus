(function () {
    'use strict';

    function startPlugin() {
        if (window.plugin_export_magnet_ready) return;
        window.plugin_export_magnet_ready = true;

        var interceptTorrServer = false;
        var interceptTimer = null;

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

        function getAuthHeaders(isJson) {
            var headers = {};
            if (isJson) headers['Content-Type'] = 'application/json';
            if (Lampa.Storage.field('torrserver_auth')) {
                var login = Lampa.Storage.field('torrserver_login') || '';
                var pass = Lampa.Storage.field('torrserver_password') || '';
                headers['Authorization'] = 'Basic ' + btoa(login + ':' + pass);
            }
            return headers;
        }

        function downloadM3UByHash(hash, title) {
            var tsUrl = getTorrServerUrl();
            var playlistUrl = tsUrl + '/stream/playlist.m3u?link=' + hash + '&m3u&_t=' + Date.now();

            Lampa.Noty.show('Запуск плейлиста: ' + (title || hash));

            $.ajax({
                url: playlistUrl,
                type: 'GET',
                headers: getAuthHeaders(false),
                timeout: 15000,
                success: function (m3uContent) {
                    if (!m3uContent || m3uContent.indexOf('#EXTM3U') === -1) {
                        Lampa.Noty.show('Пустой плейлист от TorrServer');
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
                    Lampa.Noty.show('Ошибка скачивания M3U (' + status + ')');
                }
            });
        }

        // Перехватываем нативный XMLHttpRequest.send (через него работает Lampa.Torserver.add)
        var origXHROpen = XMLHttpRequest.prototype.open;
        var origXHRSend = XMLHttpRequest.prototype.send;

        XMLHttpRequest.prototype.open = function (method, url) {
            this._reqUrl = url || '';
            return origXHROpen.apply(this, arguments);
        };

        XMLHttpRequest.prototype.send = function (body) {
            if (interceptTorrServer && this._reqUrl && this._reqUrl.indexOf('/torrents') !== -1 && typeof body === 'string') {
                try {
                    var parsed = JSON.parse(body);
                    if (parsed && parsed.action === 'add' && parsed.link) {
                        // Подменяем save_to_db на false, чтобы торрент был временным
                        parsed.save_to_db = false;
                        body = JSON.stringify(parsed);

                        interceptTorrServer = false;
                        clearTimeout(interceptTimer);

                        var torrentTitle = parsed.title || '';
                        this.addEventListener('load', function () {
                            try {
                                var res = JSON.parse(this.responseText);
                                if (res && res.hash) {
                                    downloadM3UByHash(res.hash, torrentTitle);
                                }
                            } catch (err) {}
                        });
                    }
                } catch (e) {}
            }
            return origXHRSend.call(this, body);
        };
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

                interceptTorrServer = true;
                clearTimeout(interceptTimer);
                interceptTimer = setTimeout(function () {
                    interceptTorrServer = false;
                }, 5000);

                // Вызываем штатный пункт "Добавить в Мои торренты"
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
