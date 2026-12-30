Sotuv videosi manbasi (62 s, 1920x1080, 60 kadr). Asosiy sistemaga tegishli emas, `main` ga qo'shilmaydi.
Yig'ish: `npm i --ignore-scripts`, keyin `node render.mjs --film film --video-only --workers 3`
(Windows'da `CHROME_CHANNEL=chrome`), keyin ovoz bilan birlashtirish:
`ffmpeg -i out/film/video_16x9.mp4 -i film/audio/mix.m4a -map 0:v -map 1:a -c copy -movflags +faststart GSR-sistema-video.mp4`
