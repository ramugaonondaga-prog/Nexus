(function () {
    'use strict';

    function startPlugin() {
        if (window.plugin_export_magnet_ready) return;
        window.plugin_export_magnet_ready = true;

        var currentTorrentsList = [];
        var lastClickedIndex = -1;
        var lastClickedTitle = '';

        function updateTorrentsList(data) {
            try {
                var json = typeof data === 'string' ? JSON.parse(data) : data;
                var list = null;
                if (Array.isArray(json)) list = json;
                else if (json && Array.isArray(json.Results)) list = json.Results;
                else if (json && Array.isArray(json.results)) list = json.results;
                else if (json && Array.isArray(json.torrents)) list = json.torrents;

                if (list && list.length > 0) {
                    var valid = list.filter(function (item) {
                        return item && (item.MagnetUri || item.Link || item.magnet);
                    });
                    if (valid.length > 0) {
                        // Полностью перезаписываем список — старый сериал стирается из памяти!
                        currentTorrentsList = valid;
                    }
                }
            } catch (e) {}
        }

        $(document).ajaxSuccess(function (event, xhr) {
            updateTorrentsList(xhr.responseJSON || xhr.responseText);
        });

        try {
            var origSend = XMLHttpRequest.prototype.send;
            XMLHttpRequest.prototype.send = function () {
                this.addEventListener('load', function () {
                    try {
                        if (this.responseText && (this.responseText.indexOf('MagnetUri') !== -1 || this.responseText.indexOf('magnet:?') !== -1)) {
                            updateTorrentsList(this.responseText);
                        }
                    } catch (e) {}
                });
                return origSend.apply(this, arguments);
            };
        } catch (e) {}

        // Запоминаем индекс и заголовок карточки в момент наведения/нажатия
        $(document).on('mousedown contextmenu hover:long hover:focus keydown', '.torrent-item', function () {
            if ($('.selectbox').length) return;
            var card = $(this);
            var parent = card.parent();
            lastClickedIndex = parent.children('.torrent-item').index(card);
            lastClickedTitle = card.find('.torrent-item__title').text().trim();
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

            var title = element.Title || element.title || lastClickedTitle || 'Плейлист TorrServer';
            Lampa.Noty.show('Запуск: ' + title);

            // Прямая ссылка на M3U-плейлист TorrServer для временного magnet без сохранения в БД
            var playlistUrl = tsUrl + '/stream/playlist.m3u?link=' + encodeURIComponent(magnet) + '&m3u&save=false&_t=' + Date.now();

            Lampa.Player.play({
                title: title,
                url: playlistUrl
            });
        }

        function resolveCurrentTorrent() {
            if (!currentTorrentsList.length) return null;

            // 1. Сначала пробуем найти точное совпадение по заголовку карточки
            if (lastClickedTitle) {
                var clean = lastClickedTitle.replace(/\s+/g, ' ').toLowerCase();
                for (var i = 0; i < currentTorrentsList.length; i++) {
                    var t = currentTorrentsList[i];
                    var tTitle = (t.Title || t.title || '').replace(/\s+/g, ' ').toLowerCase();
                    if (tTitle && (tTitle === clean || tTitle.indexOf(clean) !== -1 || clean.indexOf(tTitle) !== -1)) {
                        return t;
                    }
                }
            }

            // 2. Если заголовки отличаются из-за форматирования плагина — берем по порядковому индексу карточки в списке
            if (lastClickedIndex >= 0 && currentTorrentsList[lastClickedIndex]) {
                return currentTorrentsList[lastClickedIndex];
            }

            return currentTorrentsList[0];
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

                var torrentObj = resolveCurrentTorrent();
                if (torrentObj) {
                    sendMagnetAndPlay(torrentObj);
                } else {
                    Lampa.Noty.show('Список раздач пуст');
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
