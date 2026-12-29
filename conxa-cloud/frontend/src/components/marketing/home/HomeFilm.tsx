import { H2, BAND, WRAP } from './ui'

export function HomeFilm() {
  return (
    <section id="film" aria-labelledby="film-title" className={BAND}>
      <div className={`${WRAP} py-14`}>
        <h2 id="film-title" className={`${H2} mb-6`}>
          See the real app.
        </h2>
        <iframe
          src="https://www.youtube-nocookie.com/embed/fo6wKYD3oWM?rel=0"
          title="Conxa Demo: Show it Once"
          allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; web-share"
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
          loading="lazy"
          className="block aspect-video h-auto w-full rounded-2xl border border-white/14 bg-[#06080b]"
        />
      </div>
    </section>
  )
}
