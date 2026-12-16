(function () {
    'use strict';

    function startPlugin() {
        if (window.plugin_send_to_player_ready) return;
        window.plugin_send_to_player_ready = true;

        // Хранилище всех загруженных раздач по их названию
        var torrentsCache = {};

        // Перехватываем ответы jQuery.ajax, чтобы сохранить данные всех раздач из парсера (Jacred и др.)
        $(document).ajaxSuccess(function (event, xhr, settings) {
            try {
                var json = xhr.responseJSON || JSON.parse(xhr.responseText);
                var list = Array.isArray(json) ? json : (json && Array.isArray(json.Results) ? json.Results : null);
                if (list) {
                    list.forEach(function (item) {
                        if (item && item.Title && (item.MagnetUri || item.Link)) {
                            torrentsCache[item.Title.trim()] = item;
                        }
                    });
                }
            } catch (e) {}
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
                title: element.Title || 'Lampa Temp Stream',
                poster: element.Poster || '',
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
                        title: element.Title || 'Плейлист TorrServer',
                        url: playlistUrl
                    });
                },
                error: function (xhr, status) {
                    Lampa.Noty.show('Ошибка подключения к TorrServer (' + status + ')');
                }
            });
        }

        // Отслеживаем появление меню "Действие" прямо в DOM страницы
        var observer = new MutationObserver(function () {
            var selectBox = $('.selectbox');
            if (!selectBox.length) return;

            var itemsContainer = selectBox.find('.selectbox__content, .scroll__body').first();
            if (!itemsContainer.length || itemsContainer.find('.custom-send-player-item').length) return;

            // Проверяем, что открыто именно меню действий торрента
            var menuText = itemsContainer.text();
            if (menuText.indexOf('Мои торренты') === -1 && menuText.indexOf('Пометить') === -1) return;

            // Ищем выделенную раздачу на экране и её заголовок
            var focusedCard = $('.torrent-item.focus, .selector.focus').first();
            var cardTitle = focusedCard.find('.torrent-item__title').text().trim();

            // Создаем новый пункт меню по шаблону существующего пункта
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

            // Обработка нажатия (мышью или кнопкой ОК с пульта/клавиатуры)
            newItem.on('hover:enter click', function (e) {
                e.preventDefault();
                e.stopPropagation();

                Lampa.Select.close();

                // Ищем раздачу в кеше по точному или частичному совпадению заголовка
                var matchedTorrent = torrentsCache[cardTitle];
                if (!matchedTorrent && cardTitle) {
                    var keys = Object.keys(torrentsCache);
                    for (var i = 0; i < keys.length; i++) {
                        if (keys[i].indexOf(cardTitle) !== -1 || cardTitle.indexOf(keys[i]) !== -1) {
                            matchedTorrent = torrentsCache[keys[i]];
                            break;
                        }
                    }
                }

                if (matchedTorrent) {
                    sendMagnetAndPlay(matchedTorrent);
                } else {
                    Lampa.Noty.show('Не найдена magnet-ссылка для: ' + (cardTitle || 'раздачи'));
                }
            });

            // Вставляем пункт первым в меню и переинициализируем навигацию пульта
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

