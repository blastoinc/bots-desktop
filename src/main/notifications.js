const { byId } = require('./deep-links')

function notifyApproval(Notification, id, t, navigate) {
  const link = byId('approval', id)
  if (!link || !Notification.isSupported()) return false
  const notification = new Notification({
    title: t('approvalTitle'), body: t('approvalBody', { id }),
    actions: [{ type: 'button', text: t('review') }]
  })
  let opened = false
  function review() {
    if (!opened) navigate(link)
    opened = true
  }
  notification.once('click', review)
  notification.once('action', review)
  notification.show()
  return true
}
module.exports = { notifyApproval }
