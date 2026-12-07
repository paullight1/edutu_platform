import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowRight, BookOpen, Compass, Layers, Pause, Play } from 'lucide-react';
import SiteFooter from './SiteFooter';
import './MentorshipProgram.css';

const formats = [
  {
    title: 'Teach a workshop',
    description: 'Walk learners through a task you know well, from reading a scholarship brief to drafting a community project proposal.',
    image: 'library-session', alt: 'A mentor and two learners reviewing a document in a library', icon: BookOpen,
  },
  {
    title: 'Lead a series',
    description: 'Meet a group over several sessions. Help them choose a fellowship, shape a first draft and use feedback before they submit.',
    image: 'application-feedback', alt: 'Two people working through application materials together', icon: Layers,
  },
  {
    title: 'Share an opportunity',
    description: 'Introduce learners to a program in your field. Explain who can apply, what to prepare and what you wish you had known.',
    image: 'campus-opportunities', alt: 'Two people discussing a tablet on campus', icon: Compass,
  },
];

function HeroFilm() {
  const video = useRef<HTMLVideoElement>(null);
  const [loadFilm, setLoadFilm] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    const update = () => setLoadFilm(!motion.matches && !connection?.saveData);
    update();
    motion.addEventListener('change', update);
    return () => motion.removeEventListener('change', update);
  }, []);

  const toggle = () => {
    if (!video.current) setLoadFilm(true);
    else if (video.current.paused) void video.current.play().catch(() => setPlaying(false));
    else video.current.pause();
  };

  return (
    <>
      <div className="mentor-film" aria-hidden="true">
        <img src="/mentor/mentorship-poster.webp" alt="" width="1120" height="630" fetchPriority="high" />
        {loadFilm && !failed && (
          <video ref={video} muted playsInline autoPlay loop poster="/mentor/mentorship-poster.webp"
            onPlaying={() => setPlaying(true)} onWaiting={() => setPlaying(false)} onPause={() => setPlaying(false)} onError={() => setFailed(true)}
            src="/mentor/global-mentorship.mp4" />
        )}
      </div>
      {!failed && <button type="button" className="mentor-film-control" onClick={toggle}
        aria-label={loadFilm && playing ? 'Pause background video' : 'Play background video'}>
        {loadFilm && playing ? <Pause size={18} /> : <Play size={18} />}
      </button>}
    </>
  );
}

export default function MentorshipProgram({ isApprovedMentor, onApply }: { isApprovedMentor: boolean; onApply: () => void }) {
  const applyLabel = isApprovedMentor ? 'Open Mentor Studio' : 'Apply to mentor';
  return (
    <>
      <main id="main-content" className="mentor-program">
        <section className="mentor-hero" aria-labelledby="mentor-title">
          <HeroFilm />
          <div className="mentor-intro">
            <h1 id="mentor-title">Global mentorship program</h1>
            <p>Edutu pairs awardees and young leaders with learners who want to follow in their footsteps. Share the advice you needed when you were starting out.</p>
            <div className="mentor-actions">
              <button type="button" className="mentor-apply" onClick={onApply}>{applyLabel}<ArrowRight size={18} /></button>
              <a href="#how-mentorship-works">How it works <ArrowDown size={16} /></a>
            </div>
          </div>
        </section>

        <section className="mentor-section" aria-labelledby="mentor-formats">
          <h2 id="mentor-formats">What you can share</h2>
          <div className="mentor-formats">
            {formats.map(({ image, alt, icon: Icon, title, description }) => (
              <article key={image}>
                <img src={'/mentor/' + image + '.webp'} alt={alt} loading="lazy" width="640" height="420" />
                <h3><Icon size={21} aria-hidden="true" />{title}</h3>
                <p>{description}</p>
              </article>
            ))}
          </div>
        </section>

        <section id="how-mentorship-works" className="mentor-process mentor-section" aria-labelledby="mentor-process-heading">
          <div>
            <h2 id="mentor-process-heading">How the program works</h2>
            <p>This is Edutu’s global social impact initiative. Mentors give their time to help someone take a step they might otherwise have to figure out alone.</p>
          </div>
          <ol>
            <li><h3>Tell us what you know</h3><p>Share the award you earned or the work you’ve led, who you can help and proof of your experience for review.</p></li>
            <li><h3>Find a shared goal</h3><p>Pairing starts with what a learner wants to do. For example, a first-time grant applicant could learn from a young leader who funded a local project.</p></li>
            <li><h3>Give credit for the work</h3><p>Recognition starts with a specific contribution, like a workshop you taught or a project a learner put into practice. Those are the stories the program aims to celebrate.</p></li>
          </ol>
        </section>
        <section className="mentor-closing mentor-section" aria-labelledby="mentor-closing-heading">
          <h2 id="mentor-closing-heading">{isApprovedMentor ? 'Continue mentoring' : 'Become an Edutu mentor'}</h2>
          <button type="button" className="mentor-apply" onClick={onApply}>{applyLabel}<ArrowRight size={18} /></button>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
