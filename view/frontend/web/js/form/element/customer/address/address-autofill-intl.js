define([
    'PostcodeEu_AddressValidation/js/form/element/address-autofill-intl',
    'PostcodeEu_AddressValidation/js/action/customer/address/get-validated-address',
    'PostcodeEu_AddressValidation/js/model/service-status',
    'Magento_Customer/js/customer-data',
    'uiRegistry',
    'mageUtils',
], function (AddressAutofillIntl, getValidatedAddress, ServiceStatus, CustomerData, Registry, Utils) {
    'use strict';

    return AddressAutofillIntl.extend({
        defaults: {
            validationController: null,
            imports: {
                fields: '${$.parentName}:fields',
                inputs: '${$.parentName}:inputs',
                countryCode: '${$.parentName}:countryCode',
                isCountryChanged: '${$.parentName}:isCountryChanged',
                onChangeCountry: '${$.parentName}:countryCode',
                settings: '${$.parentName}:settings',
            },
        },

        initialize: function () {
            this._super();

            this.visible(this.isEnabledCountry(this.countryCode));
            this.toggleFields(!this.visible(), true);

            if (this.visible() && this.value() === '') {
                const postcode = this.inputs.postcode.value,
                    city = this.inputs.city.value,
                    {residenceLine, street} = this.splitResidenceLine();

                let prefilledAddressValue = `${postcode} ${city} ${street}`.trim();

                if (prefilledAddressValue === '') {
                    return;
                }

                this.resetInputAddress();

                if (street && postcode && city) {
                    const signal = this.createValidationSignal();

                    this.loading(true);

                    getValidatedAddress(this.countryCode, street, postcode, city, signal)
                        .then((result) => {
                            if (result !== null) {
                                return residenceLine ? {...result, residenceLine} : result;
                            }

                            // Not a residence line after all, retry with the full street.
                            if (residenceLine) {
                                const fullStreet = `${residenceLine} ${street}`;

                                prefilledAddressValue = `${postcode} ${city} ${fullStreet}`.trim();
                                return getValidatedAddress(this.countryCode, fullStreet, postcode, city, signal);
                            }

                            return null;
                        })
                        .then((result) => {
                            if (result !== null) {
                                this.address(result);
                            }
                        })
                        .catch((error) => {
                            if (error.cause?.status === 503) {
                                this.setServiceUnavailable();
                            }
                        })
                        .finally(() => {
                            this.loading(false);

                            if (signal.aborted) {
                                return; // Keep the customer's input.
                            }

                            this.value(prefilledAddressValue);
                            // The input may not be rendered yet.
                            this.inputElement?.classList.remove('postcodenl-autocomplete-address-input-blank');
                            this.validationController.abort(); // Done, remove the input listener.
                        });
                } else {
                    // Set incomplete value to trigger validation and show error message.
                    this.value(prefilledAddressValue);
                }
            }

            return this;
        },

        /**
         * Get a signal to abort validation of the saved address, when the customer starts entering another one.
         *
         * @access private
         * @return {AbortSignal}
         */
        createValidationSignal: function () {
            this.validationController = new AbortController();

            const {signal} = this.validationController;

            // Listen on the document, because the input may not be rendered yet.
            document.addEventListener('input', (e) => {
                if (e.target.id === this.uid) {
                    this.validationController.abort();
                }
            }, {signal});

            return signal;
        },

        /**
         * Split a residence line off the saved street lines.
         *
         * The first line is taken as residence line if the country uses one, and there are multiple lines.
         * Not possible with a single street line, or with split street values (where multiple lines are normal).
         *
         * @access private
         * @return {{residenceLine: string|null, street: string}}
         */
        splitResidenceLine: function () {
            const lines = [...this.inputs.street].map((input) => input.value.trim()).filter((value) => value !== ''),
                hasResidenceLine = this.settings.show_hide_address_fields === 'format'
                    && this.settings.residence_line_countries?.includes(this.countryCode)
                    && !this.settings.split_street_values
                    && lines.length > 1;

            if (!hasResidenceLine) {
                return {residenceLine: null, street: lines.join(' ')};
            }

            return {residenceLine: lines[0], street: lines.slice(1).join(' ')};
        },

        onChangeCountry: function (countryCode) {
            if (this.isCountryChanged) {
                this.validationController?.abort();
                return this._super(countryCode);
            }
        },

        resetInputAddress: function () {
            this.inputs.toArray().forEach(input => { input.value = ''; });
        },

        destruct: function () {
            this.validationController?.abort();
            this._super();
        },

        toggleFields: function (state, force) {
            if (this.countryCode === 'NL' && Utils.isObject(Registry.get(`${this.parentName}.address_autofill_nl`))) {
                return; // Toggle will be handled by NL component.
            }

            switch (this.settings.show_hide_address_fields) {
            case 'disable':
                this.inputs.toArray().forEach(input => { input.disabled = !state; });
                break;
            case 'format':
                if (!force) {
                    if (this.fields.street.style.display === 'none') {
                        return;
                    }

                    state = false;
                }

            /* falls through */
            case 'hide':
                for (const name of ['street', 'city', 'postcode']) {
                    this.fields[name].style.display = state ? '' : 'none';
                }
                break;
            }
        },

        setServiceUnavailable: function (message = ServiceStatus.defaultUnavailableMessage) {
            this._super(message);
            CustomerData.set('messages', {messages: [{type: 'error', text: message}]});
        },

    });
});
