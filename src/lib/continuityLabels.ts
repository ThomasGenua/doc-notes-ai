type Translate=(message:string)=>string;
export function invitationRole(role:string,ui:Translate){
  return role==='admin'?ui('Admin'):role==='staff'?ui('Staff'):ui('Provider');
}
export function invitationState(state:string,ui:Translate){
  return state==='accepted'?ui('Accepted'):state==='declined'?ui('Declined'):state==='revoked'?ui('Revoked'):ui('Pending');
}
export function coverageLabel(state:string,ui:Translate){
  return state==='requested'?ui('Awaiting colleague response'):state==='accepted'?ui('Accepted'):state==='declined'?ui('Declined'):state==='cancelled'?ui('Cancelled'):ui('Not requested');
}
