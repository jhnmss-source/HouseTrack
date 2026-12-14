
const { esc, skeleton, emptyRow, api, toast } = HT;

let editId = null;
let properties = [];

// LOAD PROPERTIES
async function load() {
    const table = document.getElementById('propertyTable');

    skeleton(table, 5);

    try {
        const data = await api('/api/properties');

        if (data.error) {
            table.innerHTML = emptyRow(5, data.error);
            return;
        }

        properties = Array.isArray(data)
            ? data
            : data.properties || [];

        render();

    } catch (error) {
        console.error('Load properties error:', error);
        table.innerHTML = emptyRow(5, 'Could not load properties.');
    }
}

// DISPLAY PROPERTIES
function render() {
    const search = document.getElementById('search')
        .value.trim().toLowerCase();

    const filtered = properties.filter((p) =>
        String(p.name || p.property_name || '')
            .toLowerCase()
            .includes(search)
    );

    document.getElementById('propertyTable').innerHTML =
        filtered.length
            ? filtered.map((p) => `
                <tr>
                    <td>
                        <strong>${esc(p.name || p.property_name || '')}</strong>
                    </td>

                    <td class="muted">${esc(p.address || '-')}</td>

                    <td>${esc(p.floors ?? '-')}</td>

                    <td class="muted">${esc(p.description || '-')}</td>

                    <td class="actions">
                        <button class="btn btn-outline btn-sm"
                            onclick="edit(${Number(p.property_id)})">
                            Edit
                        </button>

                        <button class="btn btn-outline btn-sm"
                            onclick="archive(${Number(p.property_id)})">
                            Archive
                        </button>
                    </td>
                </tr>
            `).join('')
            : emptyRow(
                5,
                properties.length
                    ? 'No properties match your search.'
                    : 'No properties yet. Add your first one.'
            );
}

// OPEN ADD FORM
function openForm() {
    resetForm();

    document.getElementById('formPanel').classList.add('open');

    document.getElementById('name').focus();

    document.getElementById('formPanel').scrollIntoView({
        behavior: 'smooth',
        block: 'center'
    });
}

// SAVE PROPERTY
async function save() {
    const btn = document.getElementById('saveBtn');
    const msg = document.getElementById('msg');

    const body = {
        name: document.getElementById('name').value.trim(),
        address: document.getElementById('address').value.trim(),
        floors: document.getElementById('floors').value,
        description: document.getElementById('description').value.trim()
    };

    msg.textContent = '';

    if (!body.name || !body.address || !body.floors) {
        msg.textContent = 'Please fill in all required fields.';
        return;
    }

    const floors = Number(body.floors);

    if (!Number.isInteger(floors) || floors < 1) {
        msg.textContent = 'Number of floors must be a whole number of at least 1.';
        return;
    }

    body.floors = floors;

    btn.disabled = true;
    btn.textContent = 'Saving...';

    try {
        const data = await api(
            editId
                ? '/api/properties/' + editId
                : '/api/properties',
            {
                method: editId ? 'PUT' : 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(body)
            }
        );

        if (data.error || data.success === false) {
            msg.textContent = data.error || data.message || 'Could not save property.';
            return;
        }

        toast(editId ? 'Property updated' : 'Property added');

        resetForm();
        await load();

    } catch (error) {
        console.error('Save property error:', error);
        msg.textContent = 'Something went wrong while saving the property.';

    } finally {
        btn.disabled = false;
        btn.textContent = 'Save';
    }
}

// EDIT PROPERTY
function edit(id) {
    const p = properties.find((x) =>
        Number(x.property_id) === Number(id)
    );

    if (!p) {
        toast('Property not found.', 'error');
        return;
    }

    editId = p.property_id;

    document.getElementById('formTitle').textContent = 'Edit property';
    document.getElementById('name').value = p.name || p.property_name || '';
    document.getElementById('address').value = p.address || '';
    document.getElementById('floors').value = p.floors || '';
    document.getElementById('description').value = p.description || '';
    document.getElementById('msg').textContent = '';

    const panel = document.getElementById('formPanel');

    panel.classList.remove('open');
    void panel.offsetWidth;
    panel.classList.add('open');

    panel.scrollIntoView({
        behavior: 'smooth',
        block: 'center'
    });
}

// RESET FORM
function resetForm() {
    editId = null;

    document.getElementById('formTitle').textContent = 'Add property';

    ['name', 'address', 'floors', 'description'].forEach((id) => {
        document.getElementById(id).value = '';
    });

    document.getElementById('msg').textContent = '';
    document.getElementById('formPanel').classList.remove('open');
}

// ARCHIVE PROPERTY
async function archive(id) {
    const p = properties.find((x) =>
        Number(x.property_id) === Number(id)
    );

    if (!p) {
        toast('Property not found.', 'error');
        return;
    }

    const ok = await HT.confirm({
        title: `Archive ${p.name || p.property_name}?`,
        message: 'It will be hidden from the list. You cannot undo this here.',
        confirmText: 'Archive',
        danger: true
    });

    if (!ok) return;

    try {
        const data = await api('/api/properties/' + id + '/archive', {
            method: 'PATCH'
        });

        if (data.error || data.success === false) {
            toast(data.error || data.message || 'Could not archive property.', 'error');
            return;
        }

        toast('Property archived');
        await load();

    } catch (error) {
        console.error('Archive property error:', error);
        toast('Could not archive property.', 'error');
    }
}

// SEARCH
document.getElementById('search').addEventListener('input', render);

// INITIAL LOAD
load();
