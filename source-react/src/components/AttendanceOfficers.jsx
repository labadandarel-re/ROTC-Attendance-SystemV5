import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import Icon from './Icon.jsx';
import PageHead from './PageHead.jsx';
import Empty from './Empty.jsx';
import ActionDialog from './ActionDialog.jsx';

const initial = { display_name:'', officer_id:'', platoon_id:'' };

export default function AttendanceOfficers({ notify, handleError }) {
  const [rows,setRows] = useState([]);
  const [platoons,setPlatoons] = useState([]);
  const [form,setForm] = useState(initial);
  const [open,setOpen] = useState(false);
  const [busy,setBusy] = useState(false);
  const [assignments,setAssignments] = useState({});
  const [actionDialog,setActionDialog] = useState(null);

  const load = useCallback(() => Promise.all([api('officers.php'),api('officers.php?action=platoons')])
    .then(([officers,platoonResult]) => {
      setRows(officers.data || []);
      setPlatoons(platoonResult.data || []);
      setAssignments(Object.fromEntries((officers.data || []).map(row=>[row.user_id,String(row.platoon_id || '')])));
    }).catch(handleError),[handleError]);
  useEffect(()=>{load();},[load]);

  async function create(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const result=await api('officers.php?action=create','POST',{...form,platoon_id:Number(form.platoon_id)});
      notify('success',result.message);
      setActionDialog({type:'info',title:'Attendance Officer account created',message:'Share these credentials privately. The officer must change the temporary password after signing in.',details:'Officer ID / Username: '+result.username+'\nTemporary password: '+result.temporary_password});
      setForm(initial);setOpen(false);await load();
    } catch(error) {handleError(error);} finally {setBusy(false);}
  }

  async function assign(row) {
    const platoonId=Number(assignments[row.user_id]);
    if(!Number.isSafeInteger(platoonId)||platoonId<=0){notify('error','Select a platoon before assigning this officer.');return;}
    try {
      const result=await api('officers.php?action=assign-platoon','POST',{user_id:row.user_id,platoon_id:platoonId});
      notify('success',result.message);await load();
    } catch(error){handleError(error);}
  }

  function toggle(row) {
    const active=!Number(row.is_active);
    setActionDialog({type:'confirm',tone:active?'default':'danger',
      title:active?'Activate officer account':'Deactivate officer account',
      message:(active?'Activate':'Deactivate')+' '+(row.display_name||row.username)+'?',
      confirmLabel:active?'Activate account':'Deactivate account',
      onConfirm:async()=>{try{const result=await api('officers.php?action=status','POST',{user_id:row.user_id,is_active:active});notify('success',result.message);await load();}catch(error){handleError(error);}}});
  }

  function resetPassword(row) {
    setActionDialog({type:'confirm',tone:'danger',title:'Generate temporary password',
      message:'Generate a new random temporary password for '+(row.display_name||row.username)+'? The current password will stop working.',
      confirmLabel:'Generate password',
      onConfirm:async()=>{
        try{const result=await api('officers.php?action=reset-password','POST',{user_id:row.user_id});notify('success',result.message);
          setActionDialog({type:'info',title:'Temporary officer credentials',message:'Share privately. The officer must change this password after signing in.',details:'Username: '+result.username+'\nTemporary password: '+result.temporary_password});
        }catch(error){handleError(error);}
      }});
  }

  return <div className="stack tac-view tac-officers-view">
    <PageHead title="Attendance officers" actions={<button className="btn btn-primary" type="button" onClick={()=>setOpen(v=>!v)}><Icon name="plus" size={17}/>{open?'Close form':'Add officer'}</button>}>Create limited-access accounts and assign each officer to one platoon. Officers can scan attendance only for their assigned platoon.</PageHead>
    {open && <section className="panel"><div className="panel-head"><h2 className="title-3">Create attendance officer account</h2></div>
      <form className="panel-body stack" onSubmit={create}>
        <div className="grid-2">
          <div className="field"><label htmlFor="officer-name">Officer full name</label><input id="officer-name" value={form.display_name} maxLength={120} required onChange={e=>setForm({...form,display_name:e.target.value})}/></div>
          <div className="field"><label htmlFor="officer-id">Officer ID / Username</label><input id="officer-id" value={form.officer_id} minLength={3} maxLength={40} required autoCapitalize="none" onChange={e=>setForm({...form,officer_id:e.target.value})}/><p className="field-help">A random temporary password is generated and shown once after creation.</p></div>
          <div className="field"><label htmlFor="officer-platoon">Assigned platoon</label><select id="officer-platoon" value={form.platoon_id} required onChange={e=>setForm({...form,platoon_id:e.target.value})}><option value="">Select a platoon</option>{platoons.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
        </div>
        <div className="notice notice-info"><Icon name="shield" size={17}/><span>This account can record attendance only for cadets in its assigned platoon. Unassigned officers are blocked until Admin assigns a platoon.</span></div>
        <div className="row-actions"><button className="btn btn-primary" disabled={busy||!platoons.length}>{busy?'Creating…':'Create officer account'}</button><button className="btn btn-secondary" type="button" onClick={()=>{setForm(initial);setOpen(false);}}>Cancel</button></div>
        {!platoons.length && <p className="field-help">No active platoons are available. Create or activate a platoon first.</p>}
      </form></section>}
    <section className="panel"><div className="panel-head"><div><h2 className="title-3">Officer accounts</h2><p className="caption-5">Pending assignment accounts cannot access attendance scanning until an Admin assigns a platoon.</p></div><button className="btn btn-secondary btn-sm" onClick={load}><Icon name="refresh" size={16}/>Refresh</button></div>
      <div className="table-wrap tac-table-wrap"><table className="tac-table"><thead><tr><th>Officer</th><th>Officer ID / Username</th><th>Assigned platoon</th><th>Status</th><th>Actions</th></tr></thead><tbody>
        {rows.length===0?<tr><td colSpan="5"><Empty title="No attendance officers yet">Add an officer account and assign a platoon.</Empty></td></tr>:rows.map(row=><tr key={row.user_id}>
          <td data-label="Officer" className="title-4">{row.display_name||'Unnamed officer'}</td>
          <td data-label="Username" className="mono-cell">{row.username}</td>
          <td data-label="Assigned platoon">
            {row.platoon_id?<span>{row.platoon_name||'Assigned'}</span>:<span className="tag tag-warning">Pending platoon assignment</span>}
            <div className="row-actions" style={{marginTop:6}}>
              <select aria-label={'Assign platoon to '+(row.display_name||row.username)} value={assignments[row.user_id]||''} onChange={e=>setAssignments(current=>({...current,[row.user_id]:e.target.value}))}>
                <option value="">Select platoon</option>{platoons.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <button type="button" className="btn btn-secondary btn-sm" onClick={()=>assign(row)} disabled={!assignments[row.user_id]}>Assign</button>
            </div>
          </td>
          <td data-label="Status">{Number(row.is_active)?<span className="tag tag-present">Active</span>:<span className="tag">Inactive</span>}</td>
          <td data-label="Actions"><div className="row-actions"><button className="btn btn-secondary btn-sm" onClick={()=>resetPassword(row)}>Reset password</button><button className={'btn btn-sm '+(Number(row.is_active)?'btn-danger':'btn-primary')} onClick={()=>toggle(row)}>{Number(row.is_active)?'Deactivate':'Activate'}</button></div></td>
        </tr>)}</tbody></table></div>
    </section>
    <ActionDialog dialog={actionDialog} onClose={()=>setActionDialog(null)}/>
  </div>;
}
