import ExamEditor from './ExamEditor.jsx';

/**
 * Review is the same measured exam workspace as the editor, with the Scout
 * draft panel open. Keeping one implementation means the packet preview,
 * compile path, and slot source cannot drift between the two states.
 */
export default function ExamReview() {
  return <ExamEditor review />;
}
