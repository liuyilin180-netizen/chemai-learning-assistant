import { Link } from "react-router-dom";
import { useParentFamily } from "./ParentFamily";

export function ParentFamilyBar() {
  const family = useParentFamily();
  return <header className="parent-family-bar">
    {family?.child ? <label><span className="family-avatar">{family.child.name[0]}</span>
      <select aria-label="当前孩子" value={family.child.id} onChange={e => family.select(e.target.value)}>
        {family.children.map(c => <option key={c.id} value={c.id}>{c.name}{c.localId && family.children.some(other => !other.localId && other.name === c.name) ? " · 绑定码关联" : ""}</option>)}
      </select></label> : <strong>ChemAI · 家长端</strong>}
    <nav><Link to="/parent/settings">管理</Link></nav>
  </header>;
}
