import Header from '../shell/Header.jsx';

export default function Placeholder({ title }) {
  return (
    <>
      <Header crumbs={<b>{title}</b>} />
      <div className="v2-page">
        <div className="v2-placeholder">
          <h1>{title}</h1>
          <p>V2 page shell.</p>
        </div>
      </div>
    </>
  );
}
