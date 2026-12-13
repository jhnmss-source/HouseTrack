
let editId = null;
let units = [];

function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c =>
        ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

function peso(n) {
    return '₱' + Number(n || 0).toLocaleString('en-PH', {
        maximumFractionDigits: 2
    });
}

function badgeClass(status) {
    const s = String(status || '').toLowerCase();
    if (s === 'occupied') return 'occupied';
    if (s === 'vacant') return 'vacant';
    return 'repair';
}

async function api(url, options = {}) {
    const res = await fetch(url, options);

    if (res.redirected) {
        window.location = '/login.html';
        return null;
    }

    return res.json();
}

async function load() {
    const data = await api('/api/units');

    if (!data) return;

    units = data;
    render();
}

function render() {
    const q = document.getElementById('search').value.trim().toLowerCase();
    const st = document.getElementById('filterStatus').value;

    const rows = units.filter(u =>
        (!q || String(u.unit_name).toLowerCase().includes(q)) &&
        (!st || u.status === st)
    );

    document.getElementById('list').innerHTML = rows.length
        ? rows.map(u => `
            <tr>
                <td>${esc(u.property_id)}</td>
                <td>${esc(u.unit_name)}</td>
                <td>${esc(u.description)}</td>
                <td>${peso(u.monthly_rent)}</td>
                <td>
                    <span class="badge ${badgeClass(u.status)}">
                        ${esc(String(u.status).toUpperCase())}
                    </span>
                </td>
                <td>
                    <button class="btn btn-outline btn-sm"
                        onclick="edit(${u.unit_id})">Edit</button>
                    <button class="btn btn-outline btn-sm"
                        onclick="archive(${u.unit_id})">Archive</button>
                </td>
            </tr>
        `).join('')
        : '<tr><td colspan="6" class="empty">No units found.</td></tr>';
}

function openForm() {
    resetForm();
    document.getElementById('formPanel').classList.add('open');
    document.getElementById('property').focus();
}

async function save() {
    const body = {
        property_id: document.getElementById('property').value,
        unit_name: document.getElementById('name').value.trim(),
        monthly_rent: document.getElementById('rent').value,
        status: document.getElementById('status').value,
        description: document.getElementById('description').value.trim()
    };

    const data = await api(
        editId ? '/api/units/' + editId : '/api/units',
        {
            method: editId ? 'PUT' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        }
    );

    if (!data) return;

    const failed = !!data.error ||
        /required|must|exists|not exist|not found|error/i.test(data.message || '');

    document.getElementById('msg').textContent =
        failed ? (data.error || data.message) : '';

    if (!failed) {
        resetForm();
        load();
    }
}

function edit(id) {
    const u = units.find(x => x.unit_id === id);
    if (!u) return;

    editId = u.unit_id;

    document.getElementById('formTitle').textContent = 'Edit unit';
    document.getElementById('property').value = u.property_id;
    document.getElementById('name').value = u.unit_name;
    document.getElementById('rent').value = u.monthly_rent;
    document.getElementById('status').value = u.status;
    document.getElementById('description').value = u.description || '';
    document.getElementById('msg').textContent = '';

    const panel = document.getElementById('formPanel');
    panel.classList.add('open');
    panel.scrollIntoView({ behavior: 'smooth' });
}

function resetForm() {
    editId = null;

    document.getElementById('formTitle').textContent = 'Add unit';

    ['property', 'name', 'rent', 'description'].forEach(id => {
        document.getElementById(id).value = '';
    });

    document.getElementById('status').value = 'Vacant';
    document.getElementById('msg').textContent = '';
    document.getElementById('formPanel').classList.remove('open');
}

async function archive(id) {
    if (!confirm('Archive this unit?')) return;

    await api('/api/units/' + id + '/archive', {
        method: 'PATCH'
    });

    load();
}

document.getElementById('search').addEventListener('keydown', e => {
    if (e.key === 'Enter') render();
});

document.getElementById('logoutButton').addEventListener('click', async () => {
    const response = await fetch('/auth/logout', { method: 'POST' });

    if (response.ok) {
        window.location.href = '/login.html';
    }
});

load();
