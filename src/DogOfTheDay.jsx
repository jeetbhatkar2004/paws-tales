import { useState, useEffect } from "react";

const LOADING_MESSAGE = "The dog is being fetched, Anvi...";

const OPENAI_API_KEY = import.meta.env.VITE_OPENAI_API_KEY ?? "";

const openaiBase = import.meta.env.DEV ? "/openai" : "https://api.openai.com";

/** Calendar date in America/New_York (EST/EDT) — one dog per this day. */
const easternDateKey = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

const storageKey = (dateStr) => `pawsandtales_${dateStr}`;

const readDayCache = (dateStr) => {
  try {
    const raw = localStorage.getItem(storageKey(dateStr));
    if (!raw) return null;
    const o = JSON.parse(raw);
    if (o?.v !== 1 || o.dateKey !== dateStr || !o.dog) return null;
    return o;
  } catch {
    return null;
  }
};

const mergeSaveDayCache = (dateStr, partial) => {
  const key = storageKey(dateStr);
  let prev = {};
  try {
    const raw = localStorage.getItem(key);
    if (raw) prev = JSON.parse(raw);
  } catch {
    /* ignore */
  }
  const merged = {
    v: 1,
    dateKey: dateStr,
    dog: partial.dog ?? prev.dog,
    imageDataUrl: partial.imageDataUrl ?? prev.imageDataUrl ?? null,
    imageUrl: partial.imageUrl ?? prev.imageUrl ?? null,
  };
  const write = (obj) => localStorage.setItem(key, JSON.stringify(obj));
  try {
    write(merged);
  } catch {
    try {
      write({ ...merged, imageDataUrl: null });
    } catch {
      /* ignore quota */
    }
  }
};

const pruneOldDayCaches = (keepDateStr) => {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k?.startsWith("pawsandtales_") && k !== storageKey(keepDateStr)) {
        localStorage.removeItem(k);
      }
    }
  } catch {
    /* ignore */
  }
};

const blobToDataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onloadend = () => resolve(r.result);
    r.onerror = () => reject(new Error("read failed"));
    r.readAsDataURL(blob);
  });

const dogPrompt = (date) => `The calendar date in Eastern Time (America/New_York) is ${date}. You are the creative mind behind "Paws & Tales", a daily dog character generator. Generate a unique, adorable fictional dog for THIS calendar day only. The dog should feel like an animated cartoon character — cute, expressive, full of personality.

Respond ONLY with a JSON object, no markdown, no backticks:
{
  "name": "a cute/funny/whimsical first name",
  "breed": "a real or whimsical mixed breed description",
  "age": "age in human-friendly terms like '2 years old' or 'puppy'",
  "personality": "3-4 word personality summary",
  "favorite_thing": "one quirky favorite thing",
  "backstory": "A warm, cute 2-3 sentence backstory about this dog's life and adventures. Make it heartwarming and a little funny.",
  "appearance": "A detailed 1-2 sentence physical description focusing on colors, markings, size, ear shape, tail, and expression. Be very specific about colors and features for image generation.",
  "color_accent": "one hex color that matches this dog's vibe (warm tones preferred)"
}

Make it different on different calendar days. Be creative and surprising with names and stories. This day's dog should feel special and stay consistent if asked again for the same date.`;

const imagePrompt = (dog) =>
  `A cute Pixar-style 3D animated portrait of a ${dog.breed} dog named ${dog.name}. ${dog.appearance}. The dog has big expressive eyes and a warm smile. Soft studio lighting, pastel background, minimal clean composition. The style is adorable, heartwarming, and polished like a Pixar character render. No text, no words, no watermarks.`;

export default function DogOfTheDay() {
  const [dog, setDog] = useState(null);
  const [imageUrl, setImageUrl] = useState(null);
  const [loading, setLoading] = useState(true);
  const [imageLoading, setImageLoading] = useState(true);
  const [error, setError] = useState(null);
  const [visible, setVisible] = useState(false);
  const [imgReady, setImgReady] = useState(false);

  useEffect(() => {
    const dateStr = easternDateKey();
    pruneOldDayCaches(dateStr);

    const generateImage = async (dogData, dayKey) => {
      try {
        setImageLoading(true);
        const resp = await fetch(`${openaiBase}/v1/images/generations`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${OPENAI_API_KEY}`,
          },
          body: JSON.stringify({
            model: "dall-e-3",
            prompt: imagePrompt(dogData),
            n: 1,
            size: "1024x1024",
            quality: "standard",
          }),
        });
        const data = await resp.json();
        const url = data.data?.[0]?.url;
        if (url) {
          let imageDataUrl = null;
          try {
            const imgRes = await fetch(url);
            const blob = await imgRes.blob();
            imageDataUrl = await blobToDataUrl(blob);
          } catch (e) {
            console.warn("Could not cache image bytes:", e);
          }
          setImageUrl(imageDataUrl || url);
          mergeSaveDayCache(dayKey, { dog: dogData, imageUrl: url, imageDataUrl });
        }
        setImageLoading(false);
      } catch (e) {
        console.error("Image generation failed:", e);
        setImageLoading(false);
      }
    };

    const generateDog = async () => {
      try {
        setLoading(true);
        setError(null);

        if (!OPENAI_API_KEY) {
          setError("Add VITE_OPENAI_API_KEY to a .env file in the project root.");
          setLoading(false);
          return;
        }

        const resp = await fetch(`${openaiBase}/v1/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${OPENAI_API_KEY}`,
          },
          body: JSON.stringify({
            model: "gpt-4o-mini",
            max_tokens: 1000,
            response_format: { type: "json_object" },
            messages: [{ role: "user", content: dogPrompt(dateStr) }],
          }),
        });

        const data = await resp.json();
        if (data.error?.message) {
          throw new Error(data.error.message);
        }
        const text = data.choices?.[0]?.message?.content || "";
        const cleaned = text.replace(/```json|```/g, "").trim();
        const parsed = JSON.parse(cleaned);
        setDog(parsed);
        mergeSaveDayCache(dateStr, { dog: parsed });
        setLoading(false);

        generateImage(parsed, dateStr);
      } catch (e) {
        console.error(e);
        setError("Could not fetch today's dog. Please refresh!");
        setLoading(false);
      }
    };

    const cached = readDayCache(dateStr);
    if (cached?.dog) {
      setDog(cached.dog);
      setLoading(false);
      const displaySrc = cached.imageDataUrl || cached.imageUrl;
      if (displaySrc) {
        setImageUrl(displaySrc);
        setImageLoading(false);
        return;
      }
      if (!OPENAI_API_KEY) {
        setImageLoading(false);
        return;
      }
      generateImage(cached.dog, dateStr);
      return;
    }

    if (!OPENAI_API_KEY) {
      setError("Add VITE_OPENAI_API_KEY to a .env file in the project root.");
      setLoading(false);
      return;
    }

    generateDog();
  }, []);

  useEffect(() => {
    setImgReady(false);
  }, [imageUrl]);

  const contentReady =
    Boolean(dog) &&
    !imageLoading &&
    (imageUrl ? imgReady : true);

  useEffect(() => {
    if (!contentReady) {
      setVisible(false);
      return;
    }
    const t = setTimeout(() => setVisible(true), 100);
    return () => clearTimeout(t);
  }, [contentReady]);

  const showSplash = !error && (loading || (dog && !contentReady));

  const accent = dog?.color_accent || "#f4a261";

  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Fredoka:wght@400;500;600;700&family=Nunito:wght@400;500;600;700&display=swap');

        * { margin: 0; padding: 0; box-sizing: border-box; }

        .page {
          min-height: 100vh;
          background: #fdf6f0;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          padding: 24px 16px;
          font-family: 'Nunito', sans-serif;
          position: relative;
          overflow: hidden;
        }

        .page::before {
          content: '';
          position: absolute;
          top: -120px;
          right: -120px;
          width: 400px;
          height: 400px;
          border-radius: 50%;
          background: radial-gradient(circle, ${accent}15 0%, transparent 70%);
          pointer-events: none;
        }

        .page::after {
          content: '';
          position: absolute;
          bottom: -80px;
          left: -80px;
          width: 300px;
          height: 300px;
          border-radius: 50%;
          background: radial-gradient(circle, #e8c4b820 0%, transparent 70%);
          pointer-events: none;
        }

        .header {
          text-align: center;
          margin-bottom: 32px;
          opacity: ${visible ? 1 : 0};
          transform: translateY(${visible ? 0 : -20}px);
          transition: all 0.8s cubic-bezier(0.16, 1, 0.3, 1);
        }

        .logo {
          font-family: 'Fredoka', sans-serif;
          font-weight: 700;
          font-size: 36px;
          color: #3d2c2c;
          letter-spacing: -0.5px;
          line-height: 1.1;
        }

        .logo-paw {
          display: inline-block;
          margin: 0 4px;
          font-size: 30px;
          animation: pawBounce 2s ease-in-out infinite;
        }

        @keyframes pawBounce {
          0%, 100% { transform: translateY(0) rotate(0deg); }
          25% { transform: translateY(-4px) rotate(-8deg); }
          75% { transform: translateY(-2px) rotate(4deg); }
        }

        .subtitle {
          font-size: 13px;
          color: #a08080;
          font-weight: 500;
          letter-spacing: 2px;
          text-transform: uppercase;
          margin-top: 4px;
        }

        .card {
          background: white;
          border-radius: 28px;
          max-width: 420px;
          width: 100%;
          overflow: hidden;
          box-shadow:
            0 1px 2px rgba(61, 44, 44, 0.04),
            0 4px 16px rgba(61, 44, 44, 0.06),
            0 12px 40px rgba(61, 44, 44, 0.05);
          opacity: ${visible ? 1 : 0};
          transform: translateY(${visible ? 0 : 30}px) scale(${visible ? 1 : 0.97});
          transition: all 1s cubic-bezier(0.16, 1, 0.3, 1) 0.15s;
        }

        .image-container {
          width: 100%;
          aspect-ratio: 1;
          background: linear-gradient(145deg, ${accent}18, ${accent}08);
          display: flex;
          align-items: center;
          justify-content: center;
          position: relative;
          overflow: hidden;
        }

        .dog-image {
          width: 100%;
          height: 100%;
          object-fit: cover;
        }

        .placeholder-dog {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 12px;
          color: ${accent};
        }

        .placeholder-dog svg {
          width: 120px;
          height: 120px;
          opacity: 0.5;
        }

        .placeholder-text {
          font-family: 'Fredoka', sans-serif;
          font-size: 14px;
          opacity: 0.6;
          color: #a08080;
        }

        .info {
          padding: 28px 28px 32px;
        }

        .dog-name {
          font-family: 'Fredoka', sans-serif;
          font-weight: 700;
          font-size: 28px;
          color: #3d2c2c;
          margin-bottom: 12px;
          line-height: 1.15;
        }

        .tags {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          margin-bottom: 20px;
        }

        .tag {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          padding: 5px 12px;
          border-radius: 100px;
          font-size: 12.5px;
          font-weight: 600;
          letter-spacing: 0.2px;
        }

        .tag-breed {
          background: ${accent}15;
          color: ${accent}dd;
        }

        .tag-age {
          background: #f0e6dd;
          color: #8b7355;
        }

        .tag-vibe {
          background: #e8f0e6;
          color: #5b7a52;
        }

        .backstory {
          font-size: 15px;
          line-height: 1.7;
          color: #6b5858;
          margin-bottom: 20px;
        }

        .favorite {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 14px 16px;
          background: #fdf6f0;
          border-radius: 16px;
          font-size: 13.5px;
          color: #6b5858;
        }

        .fav-label {
          font-weight: 700;
          color: #3d2c2c;
          white-space: nowrap;
        }

        .fav-icon {
          font-size: 20px;
          flex-shrink: 0;
        }

        .date-badge {
          text-align: center;
          margin-top: 24px;
          font-size: 12px;
          color: #c0a8a8;
          font-weight: 500;
          letter-spacing: 1px;
          opacity: ${visible ? 1 : 0};
          transition: opacity 1s ease 0.6s;
        }

        .loading-state {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          min-height: 400px;
          gap: 20px;
        }

        .loader {
          width: 48px;
          height: 48px;
          position: relative;
        }

        .paw-loader {
          font-size: 32px;
          animation: pawWalk 1.2s ease-in-out infinite;
        }

        @keyframes pawWalk {
          0%, 100% { transform: translateY(0) rotate(-10deg); opacity: 0.4; }
          50% { transform: translateY(-12px) rotate(10deg); opacity: 1; }
        }

        .loading-text {
          font-family: 'Fredoka', sans-serif;
          font-size: 16px;
          color: #a08080;
          animation: pulse 1.5s ease-in-out infinite;
          max-width: 320px;
          text-align: center;
          line-height: 1.45;
        }

        .preload-img {
          position: absolute;
          width: 1px;
          height: 1px;
          opacity: 0;
          pointer-events: none;
          left: -9999px;
          top: 0;
        }

        @keyframes pulse {
          0%, 100% { opacity: 0.5; }
          50% { opacity: 1; }
        }

        .error-state {
          text-align: center;
          padding: 40px;
          color: #a08080;
          font-family: 'Fredoka', sans-serif;
        }

        .error-state button {
          margin-top: 16px;
          padding: 10px 24px;
          border: none;
          border-radius: 100px;
          background: ${accent};
          color: white;
          font-family: 'Fredoka', sans-serif;
          font-size: 14px;
          font-weight: 600;
          cursor: pointer;
          transition: transform 0.2s;
        }

        .error-state button:hover {
          transform: scale(1.05);
        }
      `}</style>

      <div className="page">
        {imageUrl && !imgReady && (
          <img
            src={imageUrl}
            alt=""
            aria-hidden
            className="preload-img"
            onLoad={() => setImgReady(true)}
            onError={() => setImgReady(true)}
          />
        )}
        {error ? (
          <div className="error-state">
            <div style={{ fontSize: 48, marginBottom: 12 }}>🐶</div>
            <div>{error}</div>
            <button onClick={() => window.location.reload()}>Try Again</button>
          </div>
        ) : showSplash ? (
          <div className="loading-state">
            <div className="paw-loader">🐾</div>
            <div className="loading-text">{LOADING_MESSAGE}</div>
          </div>
        ) : dog ? (
          <>
            <div className="header">
              <div className="logo">
                Paws <span className="logo-paw">🐾</span> Tales
              </div>
              <div className="subtitle">a new friend every day</div>
            </div>

            <div className="card">
              <div className="image-container">
                {imageUrl ? (
                  <img className="dog-image" src={imageUrl} alt={dog.name} />
                ) : (
                  <div className="placeholder-dog">
                    <svg viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg">
                      <ellipse cx="60" cy="85" rx="35" ry="25" fill={`${accent}30`} />
                      <circle cx="60" cy="55" r="28" fill={`${accent}40`} />
                      <ellipse cx="38" cy="35" rx="10" ry="16" fill={`${accent}35`} transform="rotate(-15 38 35)" />
                      <ellipse cx="82" cy="35" rx="10" ry="16" fill={`${accent}35`} transform="rotate(15 82 35)" />
                      <circle cx="50" cy="50" r="4" fill={`${accent}90`} />
                      <circle cx="70" cy="50" r="4" fill={`${accent}90`} />
                      <circle cx="51" cy="49" r="1.5" fill="white" />
                      <circle cx="71" cy="49" r="1.5" fill="white" />
                      <ellipse cx="60" cy="58" rx="4" ry="3" fill={`${accent}70`} />
                      <path d="M54 64 Q60 70 66 64" stroke={`${accent}60`} strokeWidth="2" strokeLinecap="round" fill="none" />
                    </svg>
                  </div>
                )}
              </div>

              <div className="info">
                <div className="dog-name">{dog.name}</div>

                <div className="tags">
                  <span className="tag tag-breed">🦴 {dog.breed}</span>
                  <span className="tag tag-age">🎂 {dog.age}</span>
                  <span className="tag tag-vibe">✨ {dog.personality}</span>
                </div>

                <div className="backstory">{dog.backstory}</div>

                <div className="favorite">
                  <span className="fav-icon">💛</span>
                  <span>
                    <span className="fav-label">Favorite thing: </span>
                    {dog.favorite_thing}
                  </span>
                </div>
              </div>
            </div>

            <div className="date-badge">
              {new Date().toLocaleDateString("en-US", {
                timeZone: "America/New_York",
                weekday: "long",
                year: "numeric",
                month: "long",
                day: "numeric",
              })}
            </div>
          </>
        ) : null}
      </div>
    </>
  );
}
